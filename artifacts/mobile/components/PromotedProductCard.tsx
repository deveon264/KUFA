import React, { useMemo } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  Platform,
  type GestureResponderEvent,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";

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

/** Public projection of a promoted shop product (mirrors `PromotedShopProduct`). */
export interface PromotedProduct {
  id: number;
  shopId: number;
  title: string;
  price: number;
  priceType?: string | null;
  city: string;
  images: string[];
  shop: {
    id: number;
    name: string;
    logoUrl?: string | null;
  };
}

interface PromotedProductCardProps {
  product: PromotedProduct;
  showPromotedBadge?: boolean;
  variant?: "carousel" | "grid";
}

export function PromotedProductCard({
  product,
  showPromotedBadge = true,
  variant = "carousel",
}: PromotedProductCardProps) {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark, variant), [colors, isDark, variant]);

  const imageUri = resolveImageUri(product.images?.[0] ?? null);
  const priceTypeLabel = product.priceType
    ? PRICE_TYPE_LABELS[product.priceType] ?? ""
    : "";
  const shopLogoUri = resolveImageUri(product.shop.logoUrl ?? null);

  const openProduct = () => {
    router.push({
      pathname: "/shop-products/[id]",
      params: { id: product.id.toString() },
    });
  };

  const openShop = (e: GestureResponderEvent) => {
    e.stopPropagation();
    router.push({
      pathname: "/shops/[id]",
      params: { id: product.shopId.toString() },
    });
  };

  return (
    <Pressable
      onPress={openProduct}
      android_ripple={{ color: colors.borderLight }}
      style={({ pressed }) => [
        styles.card,
        pressed && Platform.OS === "ios" ? { opacity: 0.85 } : null,
      ]}
    >
      <View style={styles.imageWrap}>
        {imageUri ? (
          <Image source={{ uri: imageUri }} style={styles.image} contentFit="cover" />
        ) : (
          <View style={[styles.image, styles.imagePlaceholder]}>
            <Feather name="image" size={26} color={colors.textMuted} />
          </View>
        )}
        {showPromotedBadge ? (
          <View style={styles.boostBadge}>
            <Feather name="zap" size={10} color="#fff" />
            <Text style={styles.boostText}>Promoted</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.body}>
        <Text numberOfLines={2} style={styles.title}>
          {product.title}
        </Text>
        <View style={styles.priceRow}>
          <Text style={styles.price}>
            N$ {product.price.toLocaleString()}
            {priceTypeLabel ? (
              <Text style={styles.priceType}>{priceTypeLabel}</Text>
            ) : null}
          </Text>
        </View>

        <Pressable
          onPress={openShop}
          hitSlop={6}
          android_ripple={{ color: colors.borderLight, borderless: true }}
          style={styles.shopRow}
        >
          {shopLogoUri ? (
            <Image source={{ uri: shopLogoUri }} style={styles.shopLogo} />
          ) : (
            <View style={[styles.shopLogo, styles.shopLogoPlaceholder]}>
              <Feather name="shopping-bag" size={9} color={colors.white} />
            </View>
          )}
          <Text numberOfLines={1} style={styles.shopName}>
            {product.shop.name}
          </Text>
        </Pressable>
      </View>
    </Pressable>
  );
}

const createStyles = (c: ColorPalette, isDark: boolean, variant: "carousel" | "grid") =>
  StyleSheet.create({
    card: {
      width: variant === "grid" ? "100%" : 160,
      backgroundColor: c.card,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.borderLight,
      overflow: "hidden",
    },
    imageWrap: {
      width: "100%",
      aspectRatio: 1,
      backgroundColor: c.borderLight,
      position: "relative",
    },
    image: {
      width: "100%",
      height: "100%",
    },
    imagePlaceholder: {
      alignItems: "center",
      justifyContent: "center",
    },
    boostBadge: {
      position: "absolute",
      top: 6,
      left: 6,
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: "rgba(244,155,77,0.95)",
    },
    boostText: {
      fontSize: 10,
      fontFamily: "Inter_700Bold",
      color: "#fff",
    },
    body: {
      padding: 8,
      gap: 4,
    },
    title: {
      fontSize: 12,
      fontFamily: "Inter_500Medium",
      color: c.text,
      minHeight: 30,
    },
    priceRow: {
      flexDirection: "row",
      alignItems: "baseline",
    },
    price: {
      fontSize: 14,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    priceType: {
      fontSize: 10,
      fontFamily: "Inter_500Medium",
      color: c.textMuted,
    },
    shopRow: {
      marginTop: 4,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    shopLogo: {
      width: 16,
      height: 16,
      borderRadius: 4,
      backgroundColor: c.borderLight,
    },
    shopLogoPlaceholder: {
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "#4A8C8A" : "#3D5A4A",
    },
    shopName: {
      flexShrink: 1,
      fontSize: 11,
      fontFamily: "Inter_500Medium",
      color: c.textMuted,
    },
  });
