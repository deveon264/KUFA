import React, { useState, useRef } from "react";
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
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { useGetListingById, useSaveListing, useUnsaveListing } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";

import Colors from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { CONDITION_LABELS } from "@/constants/categories";
import { API_BASE } from "@/constants/api";

const { width } = Dimensions.get("window");

export default function ListingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);
  const [userToggled, setUserToggled] = useState(false);
  const [currentImage, setCurrentImage] = useState(0);
  const [imageViewerVisible, setImageViewerVisible] = useState(false);
  const [viewerImageIndex, setViewerImageIndex] = useState(0);
  const scrollRef = useRef<ScrollView>(null);

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const listingId = parseInt(id || "0");
  const { data: listing, isLoading: loading } = useGetListingById(listingId, {
    query: {
      enabled: listingId > 0,
    },
  });

  React.useEffect(() => {
    if (listing?.isSaved !== undefined && !userToggled) {
      setSaved(listing.isSaved);
    }
  }, [listing?.isSaved, userToggled]);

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
    setUserToggled(true);
    setSaved(next);
    try {
      if (prev) {
        await unsaveMutation.mutateAsync({ listingId });
      } else {
        await saveMutation.mutateAsync({ listingId });
      }
      queryClient.setQueriesData({ queryKey: ["/api/listings"] }, (old: any) => {
        if (!old?.listings) return old;
        return {
          ...old,
          listings: old.listings.map((l: any) =>
            l.id === listingId ? { ...l, isSaved: next } : l
          ),
        };
      });
      queryClient.setQueriesData({ queryKey: [`/api/listings/${listingId}`] }, (old: any) => {
        if (!old) return old;
        return { ...old, isSaved: next };
      });
    } catch (e) {
      setSaved(prev);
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

  const [deleting, setDeleting] = useState(false);
  const [markingSold, setMarkingSold] = useState(false);

  const handleMarkSold = () => {
    if (!listing) return;
    const nextSold = !(listing as any).isSold;
    Alert.alert(
      nextSold ? "Mark as Sold?" : "Mark as Available?",
      nextSold
        ? "This listing will show a SOLD badge."
        : "This listing will be available to buyers again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: nextSold ? "Mark Sold" : "Mark Available",
          onPress: async () => {
            setMarkingSold(true);
            try {
              const res = await fetch(`${API_BASE}/listings/${listingId}/sold`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                body: JSON.stringify({ isSold: nextSold }),
              });
              if (res.ok) {
                queryClient.setQueriesData({ queryKey: [`/api/listings/${listingId}`] }, (old: any) =>
                  old ? { ...old, isSold: nextSold } : old
                );
                queryClient.setQueriesData({ queryKey: ["/api/listings"] }, (old: any) => {
                  if (!old?.listings) return old;
                  return {
                    ...old,
                    listings: old.listings.map((l: any) =>
                      l.id === listingId ? { ...l, isSold: nextSold } : l
                    ),
                  };
                });
              } else {
                const data = await res.json();
                Alert.alert("Error", data.error || "Failed to update listing");
              }
            } catch {
              Alert.alert("Error", "Something went wrong. Please try again.");
            } finally {
              setMarkingSold(false);
            }
          },
        },
      ]
    );
  };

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
    const imageInfo = listing.images?.[0] ? `\n📸 ${listing.images[0]}` : "";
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
      imageInfo,
      ``,
      `Find it on KUFA — Namibia's marketplace!`,
    ]
      .filter(Boolean)
      .join("\n");

    try {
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
        <ActivityIndicator size="large" color={Colors.dark.primary} />
      </View>
    );
  }

  if (!listing) {
    return (
      <View style={[styles.container, styles.center]}>
        <Feather name="alert-circle" size={48} color={Colors.dark.textMuted} />
        <Text style={styles.errorText}>Listing not found</Text>
      </View>
    );
  }

  const PRICE_TYPE_LABELS: Record<string, string> = {
    per_hour: "/hr",
    per_day: "/day",
    per_week: "/wk",
    per_month: "/mo",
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

  const images = listing.images ?? [];

  return (
    <View style={styles.container}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + webBottomInset + 100 }}
      >
        <View style={styles.imageSlider}>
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
            {images.length > 0 ? (
              images.map((img, i) => (
                <Pressable
                  key={i}
                  onPress={() => {
                    setViewerImageIndex(i);
                    setImageViewerVisible(true);
                  }}
                >
                  <Image source={{ uri: img }} style={styles.sliderImage} contentFit="cover" />
                </Pressable>
              ))
            ) : (
              <View style={[styles.sliderImage, styles.placeholderImage]}>
                <Feather name="image" size={64} color={Colors.dark.textMuted} />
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
                  <Feather name="star" size={12} color={Colors.dark.background} />
                  <Text style={styles.featuredText}>Featured</Text>
                </View>
              )}
            </View>
            <Pressable style={styles.shareButton} onPress={handleShare}>
              <Feather name="share-2" size={20} color={Colors.dark.text} />
            </Pressable>
          </View>

          <Text style={styles.title}>{listing.title}</Text>

          <View style={styles.metaRow}>
            <View style={styles.metaItem}>
              <Feather name="map-pin" size={14} color={Colors.dark.textMuted} />
              <Text style={styles.metaText}>{listing.city}</Text>
            </View>
            <View style={styles.metaItem}>
              <Feather name="clock" size={14} color={Colors.dark.textMuted} />
              <Text style={styles.metaText}>{formatDate(listing.createdAt)}</Text>
            </View>
          </View>

          <View style={styles.infoCards}>
            <View style={styles.infoCard}>
              <Text style={styles.infoLabel}>Category</Text>
              <Text style={styles.infoValue}>{listing.categoryName}</Text>
            </View>
            <View style={styles.infoCard}>
              <Text style={styles.infoLabel}>Condition</Text>
              <Text style={styles.infoValue}>
                {CONDITION_LABELS[listing.condition ?? ""] || listing.condition}
              </Text>
            </View>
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
              {listing.seller.profilePhoto ? (
                <Image source={{ uri: listing.seller.profilePhoto }} style={styles.sellerAvatar} />
              ) : (
                <View style={styles.sellerAvatarPlaceholder}>
                  <Feather name="user" size={24} color={Colors.dark.textMuted} />
                </View>
              )}
              <View style={styles.sellerInfo}>
                {listing.seller.isVerified && (
                  <View style={styles.verifiedRow}>
                    <Feather name="check-circle" size={14} color={Colors.dark.accent} />
                    <Text style={styles.verifiedText}>Verified Seller</Text>
                  </View>
                )}
                <Text style={styles.sellerName}>{listing.seller.name}</Text>
                {listing.seller.rating != null && (
                  <View style={styles.ratingRow}>
                    <Feather name="star" size={12} color={Colors.dark.warning} />
                    <Text style={styles.ratingText}>{listing.seller.rating.toFixed(1)} Rating</Text>
                  </View>
                )}
              </View>
              <Feather name="chevron-right" size={20} color={Colors.dark.textMuted} />
            </Pressable>
          </View>
        </View>
      </ScrollView>

      <Pressable
        style={[styles.backButton, { top: insets.top + webTopInset + 8 }]}
        onPress={() => router.back()}
      >
        <Feather name="arrow-left" size={22} color={Colors.dark.white} />
      </Pressable>

      <Pressable
        style={[
          styles.saveButton,
          { top: insets.top + webTopInset + 8 },
          saved && { backgroundColor: Colors.dark.error },
        ]}
        onPress={toggleSave}
      >
        <Feather
          name="heart"
          size={22}
          color={Colors.dark.white}
        />
      </Pressable>

      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + webBottomInset + 8 }]}>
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
              <Feather name="edit-2" size={16} color={Colors.dark.background} />
              <Text style={styles.messageButtonText}>Edit</Text>
            </Pressable>
            <Pressable
              style={[styles.soldToggleButton, (listing as any).isSold && styles.soldToggleButtonActive]}
              onPress={handleMarkSold}
              disabled={markingSold}
            >
              {markingSold ? (
                <ActivityIndicator size="small" color={Colors.dark.white} />
              ) : (
                <>
                  <Feather
                    name={(listing as any).isSold ? "refresh-ccw" : "check-circle"}
                    size={16}
                    color={Colors.dark.white}
                  />
                  <Text style={styles.soldToggleText}>
                    {(listing as any).isSold ? "Unmark" : "Sold"}
                  </Text>
                </>
              )}
            </Pressable>
            <Pressable
              style={styles.deleteButton}
              onPress={handleDelete}
              disabled={deleting}
            >
              {deleting ? (
                <ActivityIndicator size="small" color={Colors.dark.white} />
              ) : (
                <>
                  <Feather name="trash-2" size={16} color={Colors.dark.white} />
                  <Text style={styles.deleteButtonText}>Delete</Text>
                </>
              )}
            </Pressable>
          </View>
        ) : (
          <Pressable
            style={[styles.messageButton, (listing as any).isSold && styles.messageButtonSold]}
            onPress={(listing as any).isSold ? undefined : handleMessage}
          >
            {(listing as any).isSold ? (
              <>
                <Feather name="tag" size={18} color={Colors.dark.white} />
                <Text style={styles.messageButtonText}>This item is sold</Text>
              </>
            ) : (
              <>
                <Feather name="send" size={18} color={Colors.dark.background} />
                <Text style={styles.messageButtonText}>Message Seller</Text>
              </>
            )}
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
            <Feather name="x" size={26} color={Colors.dark.white} />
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

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  errorText: {
    fontSize: 16,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.textMuted,
  },
  imageSlider: {
    width,
    height: width * 0.8,
    backgroundColor: "#F0F0F0",
  },
  sliderImage: {
    width,
    height: width * 0.8,
  },
  placeholderImage: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F0F0F0",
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
    backgroundColor: Colors.dark.primary,
    width: 20,
  },
  content: {
    padding: 16,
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
    backgroundColor: Colors.dark.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  price: {
    fontSize: 28,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.primary,
  },
  featuredBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: Colors.dark.primary,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  featuredText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.white,
  },
  title: {
    fontSize: 22,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.text,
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
    color: Colors.dark.textMuted,
  },
  infoCards: {
    flexDirection: "row",
    gap: 12,
  },
  infoCard: {
    flex: 1,
    backgroundColor: Colors.dark.surface,
    padding: 12,
    borderRadius: 12,
    gap: 4,
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  infoLabel: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
  infoValue: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.text,
  },
  descriptionSection: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.text,
  },
  description: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textSecondary,
    lineHeight: 24,
  },
  sellerSection: {
    gap: 8,
  },
  sellerCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    backgroundColor: Colors.dark.surface,
    borderRadius: 14,
    gap: 12,
    borderWidth: 1,
    borderColor: Colors.dark.border,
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
    backgroundColor: Colors.dark.surfaceLight,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: Colors.dark.border,
  },
  sellerInfo: {
    flex: 1,
    gap: 4,
  },
  sellerName: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.text,
  },
  verifiedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  verifiedText: {
    fontSize: 11,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.accent,
  },
  ratingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  ratingText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.textSecondary,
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
    backgroundColor: Colors.dark.tabBar,
    borderTopWidth: 1,
    borderTopColor: Colors.dark.border,
  },
  messageButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: Colors.dark.primary,
  },
  messageButtonText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.background,
  },
  messageButtonSold: {
    backgroundColor: Colors.dark.textMuted,
  },
  editButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: Colors.dark.accent,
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
    backgroundColor: Colors.dark.textMuted,
  },
  soldToggleText: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.white,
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
    color: Colors.dark.white,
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
    color: Colors.dark.white,
    backgroundColor: "rgba(0,0,0,0.5)",
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 16,
    overflow: "hidden",
  },
});
