import React, { useState, useEffect } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  Pressable,
  Platform,
  ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import { Feather, Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { useGetUserById, useGetListings } from "@workspace/api-client-react";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { ListingCard } from "@/components/ListingCard";
import { API_BASE } from "@/constants/api";

interface Review {
  id: number;
  rating: number;
  comment: string | null;
  createdAt: string;
  reviewer: { id: number; name: string; profilePhoto: string | null };
}

function StarRow({ rating }: { rating: number }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", gap: 2 }}>
      {[1, 2, 3, 4, 5].map((s) => (
        <Ionicons
          key={s}
          name={s <= Math.round(rating) ? "star" : "star-outline"}
          size={13}
          color={s <= Math.round(rating) ? "#F5A623" : colors.borderLight}
        />
      ))}
    </View>
  );
}

function ReviewCard({ review }: { review: Review }) {
  const colors = useColors();
  const { isDark } = useTheme();
  const reviewStyles = React.useMemo(() => createReviewStyles(colors, isDark), [colors, isDark]);
  const timeAgo = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const days = Math.floor(diff / 86400000);
    if (days === 0) return "Today";
    if (days === 1) return "Yesterday";
    if (days < 30) return `${days}d ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months}mo ago`;
    return `${Math.floor(months / 12)}y ago`;
  };

  return (
    <View style={reviewStyles.card}>
      <View style={reviewStyles.reviewHeader}>
        <View style={reviewStyles.reviewerRow}>
          {review.reviewer.profilePhoto && (review.reviewer.profilePhoto.startsWith("data:") || review.reviewer.profilePhoto.startsWith("http")) ? (
            <Image source={{ uri: review.reviewer.profilePhoto }} style={reviewStyles.reviewerAvatar} />
          ) : (
            <LinearGradient
              colors={isDark ? (["#4A8C8A", "#B8896A"] as const) : colors.gradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={reviewStyles.reviewerAvatarPlaceholder}
            >
              <Feather name="user" size={14} color={colors.white} />
            </LinearGradient>
          )}
          <View>
            <Text style={reviewStyles.reviewerName}>{review.reviewer.name}</Text>
            <Text style={reviewStyles.reviewDate}>{timeAgo(review.createdAt)}</Text>
          </View>
        </View>
        <StarRow rating={review.rating} />
      </View>
      {review.comment ? (
        <Text style={reviewStyles.reviewComment}>{review.comment}</Text>
      ) : null}
    </View>
  );
}

export default function SellerScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const sellerId = parseInt(id || "0");

  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const { data: seller, isLoading: sellerLoading } = useGetUserById(sellerId, {
    query: { enabled: sellerId > 0 },
  });

  const { data: listingsData, isLoading: listingsLoading } = useGetListings(
    { userId: sellerId },
    { query: { enabled: sellerId > 0 } },
  );

  const [reviews, setReviews] = useState<Review[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);

  useEffect(() => {
    if (sellerId <= 0) return;
    setReviewsLoading(true);
    fetch(`${API_BASE}/reviews/seller/${sellerId}`)
      .then((r) => r.json())
      .then((data) => setReviews(data.reviews || []))
      .catch(() => {})
      .finally(() => setReviewsLoading(false));
  }, [sellerId]);

  const listings = listingsData?.listings ?? [];
  const loading = sellerLoading || listingsLoading;

  const apiReviewCount = seller?.reviewCount ?? 0;
  const effectiveReviewCount = Math.max(apiReviewCount, reviews.length);
  const computedAverage =
    reviews.length > 0
      ? reviews.reduce((sum, r) => sum + (r.rating || 0), 0) / reviews.length
      : null;
  const effectiveRating: number | null =
    typeof seller?.rating === "number" && seller.rating > 0
      ? seller.rating
      : computedAverage;
  const hasTrustworthyRating = effectiveRating !== null && effectiveRating > 0;

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#F49B4D" />
      </View>
    );
  }

  if (!seller) {
    return (
      <View style={[styles.container, styles.center]}>
        <Text style={styles.errorText}>Seller not found</Text>
      </View>
    );
  }

  const joinDate = new Date(seller.createdAt).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  const renderHeader = () => (
    <View style={styles.sellerHeader}>
      <View style={styles.avatarSection}>
        {seller.profilePhoto && (seller.profilePhoto.startsWith("data:") || seller.profilePhoto.startsWith("http")) ? (
          <Image source={{ uri: seller.profilePhoto }} style={styles.avatar} />
        ) : (
          <LinearGradient
            colors={isDark ? (["#4A8C8A", "#B8896A"] as const) : colors.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.avatarPlaceholder}
          >
            <Feather name="user" size={36} color={colors.white} />
          </LinearGradient>
        )}
        <View style={styles.nameSection}>
          <View style={styles.nameRow}>
            <Text style={styles.name}>{seller.name}</Text>
            {seller.isVerified && (
              <View style={styles.verifiedBadge}>
                <Feather name="check" size={12} color={colors.background} />
              </View>
            )}
          </View>
          <Text style={styles.joinDate}>Member since {joinDate}</Text>
          {seller.city && (
            <View style={styles.locationRow}>
              <Feather name="map-pin" size={12} color={colors.textMuted} />
              <Text style={styles.locationText}>{seller.city}</Text>
            </View>
          )}
        </View>
      </View>

      <View style={styles.statsRow}>
        <View style={styles.stat}>
          <Text style={styles.statValue}>{seller.listingsCount}</Text>
          <Text style={styles.statLabel}>Listings</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.stat}>
          {effectiveReviewCount > 0 ? (
            <>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Text style={styles.statValue}>{hasTrustworthyRating ? effectiveRating!.toFixed(1) : "—"}</Text>
                <Ionicons name="star" size={16} color="#F5A623" />
              </View>
              <Text style={styles.statLabel}>{effectiveReviewCount} review{effectiveReviewCount !== 1 ? "s" : ""}</Text>
            </>
          ) : (
            <>
              <Text style={styles.statValue}>N/A</Text>
              <Text style={styles.statLabel}>No reviews</Text>
            </>
          )}
        </View>
      </View>

      <Text style={styles.listingsTitle}>Listings by {seller.name}</Text>
    </View>
  );

  const renderFooter = () => (
    <View style={styles.reviewsSection}>
      <Text style={styles.reviewsTitle}>Reviews</Text>
      {reviewsLoading ? (
        <ActivityIndicator color="#F49B4D" style={{ marginTop: 12 }} />
      ) : reviews.length === 0 ? (
        <View style={styles.noReviews}>
          <Ionicons name="star" size={32} color={colors.textMuted} />
          <Text style={styles.noReviewsText}>No reviews yet</Text>
          <Text style={styles.noReviewsSubText}>
            Reviews appear after a buyer completes a purchase
          </Text>
        </View>
      ) : (
        reviews.map((r) => <ReviewCard key={r.id} review={r} />)
      )}
    </View>
  );

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.navBar, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()} style={styles.backButton}>
          <Feather name="arrow-left" size={22} color={colors.white} />
        </Pressable>
        <Text style={styles.navTitle}>Seller Profile</Text>
        <View style={{ width: 36 }} />
      </LinearGradient>

      <FlatList
        data={listings}
        keyExtractor={(item) => item.id.toString()}
        numColumns={2}
        columnWrapperStyle={styles.row}
        ListHeaderComponent={renderHeader}
        ListFooterComponent={renderFooter}
        renderItem={({ item }) => <ListingCard listing={item} />}
        contentContainerStyle={{ paddingBottom: insets.bottom + 20, flexGrow: 0 }}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={null}
      />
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
  },
  errorText: {
    fontSize: 16,
    fontFamily: "Inter_500Medium",
    color: c.textMuted,
  },
  navBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  navTitle: {
    fontSize: 17,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  sellerHeader: {
    padding: 16,
    gap: 16,
  },
  avatarSection: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
  },
  avatarPlaceholder: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: c.border,
  },
  nameSection: {
    flex: 1,
    gap: 4,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  name: {
    fontSize: 22,
    fontFamily: "Inter_700Bold",
    color: c.text,
  },
  verifiedBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: c.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  joinDate: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  locationRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  locationText: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  statsRow: {
    flexDirection: "row",
    backgroundColor: isDark ? "#242827" : c.surface,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: c.border,
  },
  stat: {
    flex: 1,
    alignItems: "center",
    gap: 4,
  },
  statValue: {
    fontSize: 20,
    fontFamily: "Inter_700Bold",
    color: c.text,
  },
  statLabel: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  statDivider: {
    width: 1,
    backgroundColor: c.border,
  },
  listingsTitle: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
    color: c.text,
  },
  row: {
    paddingHorizontal: 12,
    gap: 12,
  },
  reviewsSection: {
    padding: 16,
    paddingTop: 24,
    gap: 12,
  },
  reviewsTitle: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
    color: c.text,
    marginBottom: 4,
  },
  noReviews: {
    alignItems: "center",
    paddingVertical: 32,
    gap: 8,
  },
  noReviewsText: {
    fontSize: 15,
    fontFamily: "Inter_500Medium",
    color: c.textSecondary,
  },
  noReviewsSubText: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    textAlign: "center",
    maxWidth: 260,
  },
});

const createReviewStyles = (c: ColorPalette, isDark = false) => StyleSheet.create({
  card: {
    backgroundColor: isDark ? "#242827" : c.surface,
    borderRadius: 14,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: c.border,
  },
  reviewHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  reviewerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  reviewerAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  reviewerAvatarPlaceholder: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: c.card,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: c.border,
  },
  reviewerName: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: c.text,
  },
  reviewDate: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  reviewComment: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: isDark ? "#f5a623" : c.textSecondary,
    lineHeight: 20,
  },
});
