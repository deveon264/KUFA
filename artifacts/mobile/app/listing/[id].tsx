import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  Pressable,
  Dimensions,
  Platform,
  ActivityIndicator,
  Share,
  Modal,
  Alert,
  type GestureResponderEvent,
} from "react-native";
import { Image } from "expo-image";
import { Feather, Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useGetListingById, useSaveListing, useUnsaveListing } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { CONDITION_LABELS } from "@/constants/categories";
import { API_BASE } from "@/constants/api";

const { width } = Dimensions.get("window");

export default function ListingDetailScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);
  const [currentImage, setCurrentImage] = useState(0);
  const [imageViewerVisible, setImageViewerVisible] = useState(false);
  const [viewerImageIndex, setViewerImageIndex] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const touchStartRef = useRef({ x: 0, y: 0 });

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const listingId = parseInt(id || "0");
  const { data: listing, isLoading: loading } = useGetListingById(listingId, {
    query: {
      enabled: listingId > 0,
    },
  });

  React.useEffect(() => {
    if (listing?.isSaved !== undefined) {
      setSaved(listing.isSaved);
    }
  }, [listing?.isSaved]);

  const saveMutation = useSaveListing();
  const unsaveMutation = useUnsaveListing();

  const toggleSave = async () => {
    if (!token) {
      router.push("/auth");
      return;
    }
    if (Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    const prev = saved;
    const next = !prev;
    setSaved(next);
    queryClient.setQueriesData({ queryKey: ["/api/listings"] }, (old: any) => {
      if (!old?.listings) return old;
      return {
        ...old,
        listings: old.listings.map((l: any) =>
          l.id === listingId ? { ...l, isSaved: next } : l
        ),
      };
    });
    queryClient.setQueryData([`/api/listings/${listingId}`], (old: any) => {
      if (!old) return old;
      return { ...old, isSaved: next };
    });
    try {
      if (prev) {
        await unsaveMutation.mutateAsync({ listingId });
      } else {
        await saveMutation.mutateAsync({ listingId });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/saved"] });
    } catch (e) {
      setSaved(prev);
      queryClient.setQueriesData({ queryKey: ["/api/listings"] }, (old: any) => {
        if (!old?.listings) return old;
        return {
          ...old,
          listings: old.listings.map((l: any) =>
            l.id === listingId ? { ...l, isSaved: prev } : l
          ),
        };
      });
      queryClient.setQueryData([`/api/listings/${listingId}`], (old: any) => {
        if (!old) return old;
        return { ...old, isSaved: prev };
      });
      console.error("Failed to toggle save:", e);
    }
  };

  const handleMessage = () => {
    if (!token) {
      router.push("/auth");
      return;
    }
    if (!listing) return;
    router.push({
      pathname: "/chat/[id]",
      params: {
        id: "new",
        receiverId: listing.seller.id.toString(),
        listingId: listing.id.toString(),
        otherUserName: listing.seller.name,
        listingTitle: listing.title,
      },
    });
  };

  const images = useMemo(() => listing?.images ?? [], [listing?.images?.join(",")]);

  useEffect(() => {
    if (scrollRef.current && currentImage > 0 && images.length > 1) {
      setTimeout(() => {
        scrollRef.current?.scrollTo({ x: currentImage * width, animated: false });
      }, 0);
    }
  }, [images]);

  const [deleting, setDeleting] = useState(false);

  const handleDelete = () => {
    Alert.alert(
      "Delete Listing",
      "Are you sure you want to delete this listing? This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setDeleting(true);
            try {
              const res = await fetch(`${API_BASE}/listings/${listingId}`, {
                method: "DELETE",
                headers: { Authorization: `Bearer ${token}` },
              });
              if (res.ok) {
                queryClient.invalidateQueries({ queryKey: ["/api/listings"] });
                router.back();
              } else {
                const data = await res.json();
                Alert.alert("Error", data.error || "Failed to delete listing");
              }
            } catch {
              Alert.alert("Error", "Something went wrong. Please try again.");
            } finally {
              setDeleting(false);
            }
          },
        },
      ]
    );
  };

  const handleShare = async () => {
    if (!listing) return;
    if (Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    const price = `N$${listing.price.toLocaleString()}`;
    const message = [
      `🛒 KUFA Marketplace`,
      ``,
      `${listing.title}`,
      `💰 ${price}`,
      `📍 ${listing.city}`,
      listing.categoryName ? `📋 ${listing.categoryName}` : "",
      listing.condition ? `✅ ${listing.condition}` : "",
      ``,
      listing.description ? `${listing.description.substring(0, 150)}${listing.description.length > 150 ? "..." : ""}` : "",
      ``,
      `Find it on KUFA — Namibia's marketplace!`,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      const firstImage = listing.images?.[0];
      const canShare = Platform.OS !== "web" && await Sharing.isAvailableAsync();
      if (firstImage && canShare && typeof firstImage === "string" && FileSystem.cacheDirectory) {
        try {
          let fileUri = "";
          let mimeType = "image/jpeg";
          let ext = "jpg";

          if (firstImage.startsWith("data:")) {
            const mimeMatch = firstImage.match(/^data:(image\/\w+);/);
            if (mimeMatch) {
              mimeType = mimeMatch[1];
              ext = mimeType.split("/")[1] === "png" ? "png" : "jpg";
            }
          }

          const fileName = `kufa_listing_${listing.id}.${ext}`;
          const cacheFile = `${FileSystem.cacheDirectory}${fileName}`;

          if (firstImage.startsWith("data:")) {
            const base64Data = firstImage.split(",")[1];
            if (base64Data) {
              await FileSystem.writeAsStringAsync(cacheFile, base64Data, {
                encoding: FileSystem.EncodingType.Base64,
              });
              fileUri = cacheFile;
            }
          } else if (firstImage.startsWith("http")) {
            const download = await FileSystem.downloadAsync(firstImage, cacheFile);
            if (download.status === 200) {
              fileUri = download.uri;
            }
          }

          if (fileUri) {
            await Sharing.shareAsync(fileUri, {
              mimeType,
              dialogTitle: message,
            });
            return;
          }
        } catch (imgErr) {
          console.warn("Image share failed, falling back to text:", imgErr);
        }
      }

      await Share.share({
        message,
        title: `${listing.title} — KUFA`,
      });
    } catch (e) {
      console.error("Share error:", e);
    }
  };

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#F49B4D" />
      </View>
    );
  }

  if (!listing) {
    return (
      <View style={[styles.container, styles.center]}>
        <Feather name="alert-circle" size={48} color={colors.textMuted} />
        <Text style={styles.errorText}>Listing not found</Text>
      </View>
    );
  }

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
  const formatPrice = (price: number) => {
    const suffix = (listing as any).priceType ? PRICE_TYPE_LABELS[(listing as any).priceType] || "" : "";
    return `N$${price.toLocaleString()}${suffix}`;
  };

  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  };

  const imageSliderHeight = width * 0.75;

  return (
    <View style={styles.container}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
        contentContainerStyle={{ paddingBottom: insets.bottom + webBottomInset + 100 }}
      >
        <View style={[styles.imageSlider, { height: imageSliderHeight + insets.top + webTopInset }]}>
          <ScrollView
            ref={scrollRef}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            bounces={false}
            overScrollMode="never"
            scrollEventThrottle={16}
            scrollEnabled={images.length > 1}
            directionalLockEnabled
            onMomentumScrollEnd={(e) => {
              const idx = Math.round(e.nativeEvent.contentOffset.x / width);
              setCurrentImage(idx);
            }}
          >
            {images.length > 0 ? (
              images.map((img, i) => (
                <Pressable
                  key={img}
                  style={{ width, height: imageSliderHeight + insets.top + webTopInset }}
                  onPressIn={(e: GestureResponderEvent) => {
                    touchStartRef.current = {
                      x: e.nativeEvent.pageX,
                      y: e.nativeEvent.pageY,
                    };
                  }}
                  onPress={(e: GestureResponderEvent) => {
                    const dx = Math.abs(e.nativeEvent.pageX - touchStartRef.current.x);
                    const dy = Math.abs(e.nativeEvent.pageY - touchStartRef.current.y);
                    if (dx < 10 && dy < 10) {
                      setViewerImageIndex(i);
                      setImageViewerVisible(true);
                    }
                  }}
                >
                  <Image source={{ uri: img }} style={{ width, height: imageSliderHeight + insets.top + webTopInset }} contentFit="cover" />
                </Pressable>
              ))
            ) : (
              <View style={[styles.placeholderImage, { width, height: imageSliderHeight + insets.top + webTopInset }]}>
                <Feather name="image" size={64} color={colors.textMuted} />
              </View>
            )}
          </ScrollView>

          {images.length > 1 && (
            <View style={styles.pagination}>
              {images.map((_, i) => (
                <View
                  key={i}
                  style={[styles.dot, currentImage === i && styles.dotActive]}
                />
              ))}
            </View>
          )}
        </View>

        <View style={styles.content}>
          <View style={styles.priceRow}>
            <View style={styles.priceLeft}>
              <Text style={styles.price}>{formatPrice(listing.price)}</Text>
              {listing.isFeatured && (
                <View style={styles.featuredBadge}>
                  <Feather name="star" size={12} color={colors.background} />
                  <Text style={styles.featuredText}>Featured</Text>
                </View>
              )}
            </View>
            <Pressable style={styles.shareButton} onPress={handleShare}>
              <Feather name="share-2" size={20} color={colors.text} />
            </Pressable>
          </View>

          <Text style={styles.title}>{listing.title}</Text>

          <View style={styles.metaRow}>
            <View style={styles.metaItem}>
              <Feather name="map-pin" size={14} color={colors.textMuted} />
              <Text style={styles.metaText}>{listing.city}</Text>
            </View>
            <View style={styles.metaItem}>
              <Feather name="clock" size={14} color={colors.textMuted} />
              <Text style={styles.metaText}>{formatDate(listing.createdAt)}</Text>
            </View>
          </View>

          <View style={styles.infoCards}>
            <View style={[styles.infoCard, !listing.condition && { flex: 1 }]}>
              <Text style={styles.infoLabel}>Category</Text>
              <Text style={styles.infoValue}>{listing.categoryName}</Text>
            </View>
            {listing.condition ? (
              <View style={styles.infoCard}>
                <Text style={styles.infoLabel}>Condition</Text>
                <Text style={styles.infoValue}>
                  {CONDITION_LABELS[listing.condition] || listing.condition}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.descriptionSection}>
            <Text style={styles.sectionTitle}>Description</Text>
            <Text style={styles.description}>{listing.description}</Text>
          </View>

          <View style={styles.sellerSection}>
            <Text style={styles.sectionTitle}>Seller</Text>
            <Pressable
              style={styles.sellerCard}
              onPress={() =>
                router.push({
                  pathname: "/seller/[id]",
                  params: { id: listing.seller.id.toString() },
                })
              }
            >
              {listing.seller.profilePhoto && (listing.seller.profilePhoto.startsWith("data:") || listing.seller.profilePhoto.startsWith("http")) ? (
                <Image source={{ uri: listing.seller.profilePhoto }} style={styles.sellerAvatar} />
              ) : (
                <LinearGradient
                  colors={isDark ? ["#4A8C8A", "#B8896A"] : colors.gradient as unknown as string[]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.sellerAvatarPlaceholder}
                >
                  <Feather name="user" size={24} color={colors.white} />
                </LinearGradient>
              )}
              <View style={styles.sellerInfo}>
                {listing.seller.isVerified && (
                  <View style={styles.verifiedRow}>
                    <Feather name="check-circle" size={14} color={colors.accent} />
                    <Text style={styles.verifiedText}>Verified Seller</Text>
                  </View>
                )}
                <Text style={styles.sellerName}>{listing.seller.name}</Text>
                {listing.seller.rating != null && (
                  <View style={styles.ratingRow}>
                    <Feather name="star" size={12} color={colors.warning} />
                    <Text style={styles.ratingText}>{listing.seller.rating.toFixed(1)} Rating</Text>
                  </View>
                )}
              </View>
              <Feather name="chevron-right" size={20} color={colors.textMuted} />
            </Pressable>
          </View>
        </View>
      </ScrollView>

      <Pressable
        style={[styles.backButton, { top: insets.top + webTopInset + 8 }]}
        onPress={() => router.back()}
      >
        <Feather name="arrow-left" size={22} color={colors.white} />
      </Pressable>

      <Pressable
        style={[
          styles.saveButton,
          { top: insets.top + webTopInset + 8 },
          !isDark && saved && { backgroundColor: "rgba(0,0,0,0.3)" },
        ]}
        onPress={toggleSave}
      >
        <Ionicons
          name={saved ? "heart" : "heart-outline"}
          size={22}
          color={isDark ? (saved ? "#F3AA74" : colors.white) : (saved ? "#EF4444" : colors.white)}
        />
      </Pressable>

      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + webBottomInset + 16 }]}>
        {user && listing.seller.id === user.id ? (
          <View style={{ flexDirection: "row", flex: 1, gap: 8 }}>
            <Pressable
              style={styles.editButton}
              onPress={() =>
                router.push({
                  pathname: "/edit-listing",
                  params: { id: listing.id.toString() },
                })
              }
            >
              <Feather name="edit-2" size={16} color={colors.background} />
              <Text style={styles.messageButtonText}>Edit</Text>
            </Pressable>
            <Pressable
              style={styles.deleteButton}
              onPress={handleDelete}
              disabled={deleting}
            >
              {deleting ? (
                <ActivityIndicator size="small" color={colors.white} />
              ) : (
                <>
                  <Feather name="trash-2" size={16} color={colors.white} />
                  <Text style={styles.deleteButtonText}>Delete</Text>
                </>
              )}
            </Pressable>
          </View>
        ) : (
          <Pressable
            style={styles.messageButton}
            onPress={handleMessage}
          >
            <Feather name="send" size={18} color={colors.background} />
            <Text style={styles.messageButtonText}>Message Seller</Text>
          </Pressable>
        )}
      </View>

      <Modal
        visible={imageViewerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setImageViewerVisible(false)}
      >
        <View style={styles.viewerOverlay}>
          <Pressable
            style={[styles.viewerClose, { top: insets.top + 12 }]}
            onPress={() => setImageViewerVisible(false)}
          >
            <Feather name="x" size={26} color={colors.white} />
          </Pressable>

          <ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            contentOffset={{ x: viewerImageIndex * width, y: 0 }}
            onMomentumScrollEnd={(e) => {
              const idx = Math.round(e.nativeEvent.contentOffset.x / width);
              setViewerImageIndex(idx);
            }}
          >
            {images.map((img, i) => (
              <ScrollView
                key={i}
                maximumZoomScale={4}
                minimumZoomScale={1}
                showsVerticalScrollIndicator={false}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.viewerImageWrap}
                centerContent
              >
                <Image
                  source={{ uri: img }}
                  style={styles.viewerImage}
                  contentFit="contain"
                />
              </ScrollView>
            ))}
          </ScrollView>

          {images.length > 1 && (
            <View style={[styles.viewerCounter, { bottom: insets.bottom + 20 }]}>
              <Text style={styles.viewerCounterText}>
                {viewerImageIndex + 1} / {images.length}
              </Text>
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (c: ColorPalette, isDark = false) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  errorText: {
    fontSize: 16,
    fontFamily: "Inter_500Medium",
    color: c.textMuted,
  },
  imageSlider: {
    width,
    backgroundColor: c.surface,
    overflow: "hidden",
  },
  placeholderImage: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: isDark ? "#242827" : c.surface,
  },
  backButton: {
    position: "absolute",
    left: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
  },
  saveButton: {
    position: "absolute",
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 20,
  },
  pagination: {
    position: "absolute",
    bottom: 16,
    left: 0,
    right: 0,
    flexDirection: "row",
    justifyContent: "center",
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "rgba(255,255,255,0.4)",
  },
  dotActive: {
    backgroundColor: c.primary,
    width: 20,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    gap: 16,
  },
  priceRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  priceLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  shareButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: isDark ? "#242827" : c.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: c.border,
  },
  price: {
    fontSize: 28,
    fontFamily: "Inter_700Bold",
    color: c.primary,
  },
  featuredBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: c.primary,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  featuredText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  title: {
    fontSize: 22,
    fontFamily: "Inter_600SemiBold",
    color: c.text,
    lineHeight: 30,
  },
  metaRow: {
    flexDirection: "row",
    gap: 16,
  },
  metaItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  metaText: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  infoCards: {
    flexDirection: "row",
    gap: 12,
  },
  infoCard: {
    flex: 1,
    backgroundColor: isDark ? "#242827" : c.surface,
    padding: 12,
    borderRadius: 12,
    gap: 4,
    borderWidth: 1,
    borderColor: c.border,
  },
  infoLabel: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  infoValue: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: c.text,
  },
  descriptionSection: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontFamily: "Inter_700Bold",
    color: c.text,
  },
  description: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.textSecondary,
    lineHeight: 24,
  },
  sellerSection: {
    gap: 8,
  },
  sellerCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    backgroundColor: isDark ? "#242827" : c.surface,
    borderRadius: 14,
    gap: 12,
    borderWidth: 1,
    borderColor: c.border,
  },
  sellerAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  sellerAvatarPlaceholder: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: c.surfaceLight,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: c.border,
  },
  sellerInfo: {
    flex: 1,
    gap: 4,
  },
  sellerName: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: c.text,
  },
  verifiedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  verifiedText: {
    fontSize: 11,
    fontFamily: "Inter_600SemiBold",
    color: c.accent,
  },
  ratingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  ratingText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: c.textSecondary,
  },
  bottomBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    gap: 10,
    backgroundColor: c.tabBar,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  messageButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: c.primary,
  },
  messageButtonText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: c.background,
  },
  messageButtonSold: {
    backgroundColor: c.textMuted,
  },
  editButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: c.accent,
  },
  soldToggleButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: "#22C55E",
  },
  soldToggleButtonActive: {
    backgroundColor: c.textMuted,
  },
  soldToggleText: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  deleteButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: "#E53935",
  },
  deleteButtonText: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  viewerOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.95)",
    justifyContent: "center",
  },
  viewerClose: {
    position: "absolute",
    right: 16,
    zIndex: 10,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  viewerImageWrap: {
    width,
    height: width * 1.2,
    justifyContent: "center",
    alignItems: "center",
  },
  viewerImage: {
    width,
    height: width * 1.2,
  },
  viewerCounter: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
  },
  viewerCounterText: {
    fontSize: 14,
    fontFamily: "Inter_500Medium",
    color: c.white,
    backgroundColor: "rgba(0,0,0,0.5)",
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 16,
    overflow: "hidden",
  },
});
