import React, { useState, useEffect, useRef } from "react";
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  Pressable,
  Dimensions,
  Platform,
  Linking,
  Alert,
  ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";

import Colors from "@/constants/colors";
import { API_BASE } from "@/constants/api";
import { useAuth } from "@/context/AuthContext";
import { CONDITION_LABELS } from "@/constants/categories";

const { width } = Dimensions.get("window");

interface Listing {
  id: number;
  title: string;
  description: string;
  price: number;
  categoryName: string;
  condition: string;
  city: string;
  images: string[];
  contactPhone: string;
  isFeatured: boolean;
  isBoosted: boolean;
  isSaved: boolean;
  seller: {
    id: number;
    name: string;
    profilePhoto: string | null;
    isVerified: boolean;
    rating: number | null;
  };
  createdAt: string;
  distance: number | null;
}

export default function ListingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { token, user } = useAuth();
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);
  const [currentImage, setCurrentImage] = useState(0);
  const scrollRef = useRef<ScrollView>(null);

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  useEffect(() => {
    fetchListing();
  }, [id]);

  const fetchListing = async () => {
    try {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch(`${API_BASE}/listings/${id}`, { headers });
      const data = await res.json();
      setListing(data);
      setSaved(data.isSaved);
    } catch (e) {
      console.error("Failed to load listing:", e);
    } finally {
      setLoading(false);
    }
  };

  const toggleSave = async () => {
    if (!token) {
      router.push("/auth");
      return;
    }
    if (Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    try {
      const method = saved ? "DELETE" : "POST";
      await fetch(`${API_BASE}/saved/${id}`, {
        method,
        headers: { Authorization: `Bearer ${token}` },
      });
      setSaved(!saved);
    } catch (e) {
      console.error("Failed to toggle save:", e);
    }
  };

  const handleWhatsApp = () => {
    if (!listing) return;
    const phone = listing.contactPhone.replace(/\D/g, "");
    const message = `Hi, I'm interested in your listing "${listing.title}" on KUFA.`;
    Linking.openURL(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`);
  };

  const handleCall = () => {
    if (!listing) return;
    Linking.openURL(`tel:${listing.contactPhone}`);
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

  const formatPrice = (price: number) => `N$${price.toLocaleString()}`;

  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  };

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
            {listing.images.length > 0 ? (
              listing.images.map((img, i) => (
                <Image key={i} source={{ uri: img }} style={styles.sliderImage} contentFit="cover" />
              ))
            ) : (
              <View style={[styles.sliderImage, styles.placeholderImage]}>
                <Feather name="image" size={64} color={Colors.dark.textMuted} />
              </View>
            )}
          </ScrollView>

          <Pressable
            style={[styles.backButton, { top: insets.top + webTopInset + 8 }]}
            onPress={() => router.back()}
          >
            <Feather name="arrow-left" size={22} color={Colors.dark.text} />
          </Pressable>

          <Pressable
            style={[styles.saveButton, { top: insets.top + webTopInset + 8 }]}
            onPress={toggleSave}
          >
            <Feather
              name={saved ? "heart" : "heart"}
              size={22}
              color={saved ? Colors.dark.error : Colors.dark.text}
            />
          </Pressable>

          {listing.images.length > 1 && (
            <View style={styles.pagination}>
              {listing.images.map((_, i) => (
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
            <Text style={styles.price}>{formatPrice(listing.price)}</Text>
            {listing.isFeatured && (
              <View style={styles.featuredBadge}>
                <Feather name="star" size={12} color={Colors.dark.background} />
                <Text style={styles.featuredText}>Featured</Text>
              </View>
            )}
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
                {CONDITION_LABELS[listing.condition] || listing.condition}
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
                <View style={styles.sellerNameRow}>
                  <Text style={styles.sellerName}>{listing.seller.name}</Text>
                  {listing.seller.isVerified && (
                    <View style={styles.verifiedBadge}>
                      <Feather name="check" size={10} color={Colors.dark.background} />
                    </View>
                  )}
                </View>
                {listing.seller.rating && (
                  <View style={styles.ratingRow}>
                    <Feather name="star" size={12} color={Colors.dark.warning} />
                    <Text style={styles.ratingText}>{listing.seller.rating.toFixed(1)}</Text>
                  </View>
                )}
              </View>
              <Feather name="chevron-right" size={20} color={Colors.dark.textMuted} />
            </Pressable>
          </View>
        </View>
      </ScrollView>

      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + webBottomInset + 8 }]}>
        <Pressable style={styles.actionButton} onPress={handleWhatsApp}>
          <Feather name="message-square" size={20} color={Colors.dark.primary} />
          <Text style={styles.actionText}>WhatsApp</Text>
        </Pressable>
        <Pressable style={styles.actionButton} onPress={handleCall}>
          <Feather name="phone" size={20} color={Colors.dark.primary} />
          <Text style={styles.actionText}>Call</Text>
        </Pressable>
        <Pressable style={styles.messageButton} onPress={handleMessage}>
          <Feather name="send" size={18} color={Colors.dark.background} />
          <Text style={styles.messageButtonText}>Message</Text>
        </Pressable>
      </View>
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
    backgroundColor: Colors.dark.surface,
  },
  sliderImage: {
    width,
    height: width * 0.8,
  },
  placeholderImage: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: Colors.dark.surface,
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
    color: Colors.dark.background,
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
  },
  sellerInfo: {
    flex: 1,
    gap: 4,
  },
  sellerNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sellerName: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.text,
  },
  verifiedBadge: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: Colors.dark.primary,
    alignItems: "center",
    justifyContent: "center",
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
    padding: 16,
    gap: 10,
    backgroundColor: Colors.dark.tabBar,
    borderTopWidth: 1,
    borderTopColor: Colors.dark.border,
  },
  actionButton: {
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.dark.primary,
  },
  actionText: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.primary,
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
});
