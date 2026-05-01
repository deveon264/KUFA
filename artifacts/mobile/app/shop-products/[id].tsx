import React, { useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Feather, Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { useGetShopProductById } from "@workspace/api-client-react";
import { resolveImageUri } from "@/lib/imageUrl";
import { CONDITION_LABELS } from "@/constants/categories";

const { width } = Dimensions.get("window");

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

// Public detail screen for a single shop product. Visibility is enforced
// server-side. Owner sees an Edit shortcut; shoppers see Call + WhatsApp
// pinned to the product's contactPhone.
export default function ShopProductDetailScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  const productId = parseInt(id || "0", 10);

  const {
    data: product,
    isLoading,
    error,
  } = useGetShopProductById(productId, { query: { enabled: productId > 0 } });

  const [currentImage, setCurrentImage] = useState(0);
  const scrollRef = useRef<ScrollView>(null);

  const images = useMemo(
    () =>
      (product?.images ?? [])
        .map((img: string) => resolveImageUri(img))
        .filter((u): u is string => !!u),
    [product?.images?.join(",")],
  );

  if (isLoading && !product) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#F49B4D" />
      </View>
    );
  }

  if (!product || error) {
    return (
      <View style={styles.container}>
        <Header onBack={() => router.back()} title="Product" />
        <View style={[styles.center, { flex: 1, padding: 24 }]}>
          <Feather name="package" size={48} color={colors.textMuted} />
          <Text style={styles.errorTitle}>Product unavailable</Text>
          <Text style={styles.errorSub}>
            It may have been removed, paused, or sold out.
          </Text>
        </View>
      </View>
    );
  }

  const shop = product.shop;
  const shopLogoUri = resolveImageUri(shop.logoUrl ?? null);
  const isOwner = !!user && typeof shop.ownerId === "number" && shop.ownerId === user.id;
  const isHidden = product.status !== "active";

  const priceTypeLabel = product.priceType
    ? PRICE_TYPE_LABELS[product.priceType] ?? ""
    : "";

  const onWhatsApp = () => {
    if (!product.contactPhone) return;
    const digits = product.contactPhone.replace(/[^0-9]/g, "");
    Linking.openURL(`https://wa.me/${digits}`);
  };

  const onCall = () => {
    if (!product.contactPhone) return;
    Linking.openURL(`tel:${product.contactPhone}`);
  };

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + 100 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.galleryWrap}>
          {images.length > 0 ? (
            <ScrollView
              ref={scrollRef}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => {
                const idx = Math.round(e.nativeEvent.contentOffset.x / width);
                setCurrentImage(idx);
              }}
            >
              {images.map((uri, idx) => (
                <Image
                  key={idx}
                  source={{ uri }}
                  style={{ width, height: width }}
                  contentFit="cover"
                />
              ))}
            </ScrollView>
          ) : (
            <View style={[styles.galleryPlaceholder, { width, height: width }]}>
              <Feather name="image" size={64} color={colors.textMuted} />
            </View>
          )}

          <Pressable
            onPress={() => router.back()}
            style={[styles.iconBtn, { top: insets.top + 8, left: 12 }]}
            hitSlop={8}
          >
            <Feather name="arrow-left" size={22} color="#fff" />
          </Pressable>

          {images.length > 1 ? (
            <View style={styles.dots}>
              {images.map((_, i) => (
                <View
                  key={i}
                  style={[
                    styles.dot,
                    i === currentImage && styles.dotActive,
                  ]}
                />
              ))}
            </View>
          ) : null}
        </View>

        {isHidden ? (
          <View style={styles.hiddenBanner}>
            <Feather name="eye-off" size={14} color="#9A6B00" />
            <Text style={styles.hiddenBannerText}>
              This product is currently {product.status} — only you can see it.
            </Text>
          </View>
        ) : null}

        <View style={styles.body}>
          <Pressable
            style={styles.shopPill}
            onPress={() =>
              router.push({
                pathname: "/shops/[id]",
                params: { id: shop.id.toString() },
              })
            }
          >
            {shopLogoUri ? (
              <Image source={{ uri: shopLogoUri }} style={styles.shopLogo} />
            ) : (
              <View style={[styles.shopLogo, styles.shopLogoPlaceholder]}>
                <Feather name="shopping-bag" size={11} color="#fff" />
              </View>
            )}
            <Text style={styles.shopName} numberOfLines={1}>
              {shop.name}
            </Text>
            {shop.ownerVerified ? (
              <Ionicons name="checkmark-circle" size={14} color="#1E88E5" />
            ) : null}
            <Feather name="chevron-right" size={14} color={colors.textMuted} />
          </Pressable>

          <Text style={styles.title}>{product.title}</Text>
          <View style={styles.priceRow}>
            <Text style={styles.price}>
              N$ {product.price.toLocaleString()}
              {priceTypeLabel ? (
                <Text style={styles.priceType}>{priceTypeLabel}</Text>
              ) : null}
            </Text>
          </View>

          <View style={styles.metaRow}>
            <View style={styles.metaChip}>
              <Feather name="map-pin" size={12} color={colors.textMuted} />
              <Text style={styles.metaText}>{product.city}</Text>
            </View>
            {product.condition ? (
              <View style={styles.metaChip}>
                <Feather name="tag" size={12} color={colors.textMuted} />
                <Text style={styles.metaText}>
                  {CONDITION_LABELS[product.condition] ?? product.condition}
                </Text>
              </View>
            ) : null}
            {product.categoryName ? (
              <View style={styles.metaChip}>
                <Feather name="grid" size={12} color={colors.textMuted} />
                <Text style={styles.metaText}>{product.categoryName}</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.divider} />

          <Text style={styles.sectionLabel}>Description</Text>
          <Text style={styles.description}>{product.description}</Text>
        </View>
      </ScrollView>

      <View style={[styles.ctaBar, { paddingBottom: insets.bottom || 12 }]}>
        {isOwner ? (
          <Pressable
            style={[styles.ctaPrimary, { backgroundColor: colors.text }]}
            onPress={() =>
              router.push({
                pathname: "/shop/edit-shop-product",
                params: { id: String(product.id) },
              })
            }
          >
            <Feather name="edit-2" size={16} color={colors.background} />
            <Text style={[styles.ctaPrimaryText, { color: colors.background }]}>
              Edit
            </Text>
          </Pressable>
        ) : (
          <>
            <Pressable
              style={[styles.ctaPrimary, { backgroundColor: colors.text }]}
              onPress={onCall}
            >
              <Feather name="phone" size={16} color={colors.background} />
              <Text style={[styles.ctaPrimaryText, { color: colors.background }]}>
                Call
              </Text>
            </Pressable>
            <Pressable
              style={[styles.ctaPrimary, { backgroundColor: "#25D366" }]}
              onPress={onWhatsApp}
            >
              <Ionicons name="logo-whatsapp" size={18} color="#fff" />
              <Text style={styles.ctaPrimaryText}>WhatsApp</Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

function Header({ onBack, title }: { onBack: () => void; title: string }) {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  return (
    <LinearGradient
      colors={colors.gradient}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={[styles.fallbackHeader, { paddingTop: insets.top + 8 }]}
    >
      <Pressable onPress={onBack} style={styles.backBtn}>
        <Feather name="arrow-left" size={22} color={colors.white} />
      </Pressable>
      <Text style={styles.headerTitle}>{title}</Text>
      <View style={{ width: 36 }} />
    </LinearGradient>
  );
}

const createStyles = (c: ColorPalette, isDark: boolean) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: c.background,
    },
    center: {
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    errorTitle: {
      fontSize: 16,
      fontFamily: "Inter_700Bold",
      color: c.text,
      marginTop: 8,
    },
    errorSub: {
      fontSize: 13,
      color: c.textMuted,
      textAlign: "center",
      fontFamily: "Inter_400Regular",
    },
    fallbackHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    backBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    headerTitle: {
      fontSize: 17,
      fontFamily: "Inter_600SemiBold",
      color: c.white,
    },
    galleryWrap: {
      width: "100%",
      backgroundColor: c.borderLight,
      position: "relative",
    },
    galleryPlaceholder: {
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.borderLight,
    },
    iconBtn: {
      position: "absolute",
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: "rgba(0,0,0,0.45)",
      alignItems: "center",
      justifyContent: "center",
    },
    dots: {
      position: "absolute",
      bottom: 12,
      left: 0,
      right: 0,
      flexDirection: "row",
      justifyContent: "center",
      gap: 6,
    },
    dot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: "rgba(255,255,255,0.5)",
    },
    dotActive: {
      backgroundColor: "#fff",
      width: 18,
    },
    hiddenBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginHorizontal: 16,
      marginTop: 12,
      padding: 10,
      borderRadius: 10,
      backgroundColor: isDark ? "rgba(245,166,35,0.18)" : "rgba(245,166,35,0.14)",
      borderWidth: 1,
      borderColor: "rgba(245,166,35,0.4)",
    },
    hiddenBannerText: {
      fontSize: 12,
      fontFamily: "Inter_500Medium",
      color: isDark ? "#F2C46B" : "#9A6B00",
      flexShrink: 1,
    },
    body: {
      padding: 16,
      gap: 10,
    },
    shopPill: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 999,
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.borderLight,
    },
    shopLogo: {
      width: 18,
      height: 18,
      borderRadius: 5,
    },
    shopLogoPlaceholder: {
      backgroundColor: isDark ? "#4A8C8A" : "#3D5A4A",
      alignItems: "center",
      justifyContent: "center",
    },
    shopName: {
      fontSize: 12,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
      maxWidth: 180,
    },
    title: {
      fontSize: 22,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    priceRow: {
      flexDirection: "row",
      alignItems: "baseline",
    },
    price: {
      fontSize: 24,
      fontFamily: "Inter_700Bold",
      color: c.accent,
    },
    priceType: {
      fontSize: 14,
      fontFamily: "Inter_500Medium",
      color: c.textMuted,
    },
    metaRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 4,
    },
    metaChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.borderLight,
    },
    metaText: {
      fontSize: 12,
      fontFamily: "Inter_500Medium",
      color: c.text,
    },
    divider: {
      height: 1,
      backgroundColor: c.borderLight,
      marginVertical: 12,
    },
    sectionLabel: {
      fontSize: 14,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    description: {
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Inter_400Regular",
      color: c.text,
    },
    ctaBar: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 10,
      backgroundColor: c.background,
      borderTopWidth: 1,
      borderTopColor: c.borderLight,
    },
    ctaSecondary: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.borderLight,
      alignItems: "center",
      justifyContent: "center",
    },
    ctaPrimary: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: "#F49B4D",
      paddingVertical: 12,
      borderRadius: 12,
    },
    ctaPrimaryText: {
      color: "#fff",
      fontSize: 14,
      fontFamily: "Inter_700Bold",
    },
  });
