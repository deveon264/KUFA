import React, { useState, useCallback } from "react";
import {
  StyleSheet,
  Text,
  View,
  Pressable,
  ScrollView,
  RefreshControl,
  Platform,
  Alert,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { useShop } from "@/context/ShopContext";
import { resolveImageUri } from "@/lib/imageUrl";

export default function ProfileScreen() {
  const colors = useColors();
  const { isDark, toggleTheme } = useTheme();
  const styles = createStyles(colors, isDark);
  const insets = useSafeAreaInsets();
  const { user, token, logout, refreshProfile } = useAuth();
  const { shop, refresh: refreshShop } = useShop();

  const [refreshing, setRefreshing] = useState(false);
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshProfile(), refreshShop()]);
    } finally {
      setRefreshing(false);
    }
  }, [refreshProfile, refreshShop]);

  useFocusEffect(
    useCallback(() => {
      if (token) {
        refreshProfile();
        refreshShop();
      }
    }, [token, refreshProfile, refreshShop])
  );

  const handleLogout = () => {
    if (Platform.OS === "web") {
      logout();
      return;
    }
    Alert.alert("Logout", "Are you sure you want to logout?", [
      { text: "Cancel", style: "cancel" },
      { text: "Logout", style: "destructive", onPress: logout },
    ]);
  };

  if (!token || !user) {
    return (
      <View style={[styles.container, styles.center]}>
        <View style={styles.authPrompt}>
          <LinearGradient
            colors={colors.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.authIconWrap}
          >
            <Feather name="user" size={40} color={colors.white} />
          </LinearGradient>
          <Text style={styles.authTitle}>Welcome to KUFA</Text>
          <Text style={styles.authSubtitle}>Sign in to post listings, save items, and message sellers</Text>
          <Pressable style={styles.signInButton} onPress={() => router.push("/auth")}>
            <Text style={styles.signInButtonText}>Sign In</Text>
          </Pressable>
          <Pressable onPress={() => router.push({ pathname: "/auth", params: { mode: "register" } })}>
            <Text style={styles.registerText}>
              Don't have an account? <Text style={styles.registerLink}>Register</Text>
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const joinDate = new Date(user.createdAt).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  const userPhoto = resolveImageUri(user.profilePhoto);

  return (
    <View style={styles.container}>
      {/* Gradient Header */}
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.headerBar, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()}>
          <Feather name="arrow-left" size={24} color={colors.white} />
        </Pressable>
        <Text style={styles.headerTitle}>Profile</Text>
        <View style={{ width: 24 }} />
      </LinearGradient>

      <ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + webBottomInset + 80 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#F49B4D"
            colors={["#F49B4D"]}
          />
        }
      >
      {/* Avatar & User Info */}
      <View style={styles.profileHeader}>
        <View style={styles.avatarSection}>
          {userPhoto ? (
            <Image source={{ uri: userPhoto }} style={styles.avatar} />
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
          <View style={styles.profileInfo}>
            <View style={styles.nameRow}>
              <Text style={styles.name}>{user.name}</Text>
              {user.isVerified && (
                <View style={styles.verifiedBadge}>
                  <Feather name="check" size={12} color={colors.white} />
                </View>
              )}
            </View>
            <Text style={styles.joinDate}>Member since {joinDate}</Text>
          </View>
        </View>

        {/* Edit Profile Button */}
        <Pressable style={styles.editButton} onPress={() => router.push("/edit-profile")}>
          <Text style={styles.editButtonText}>Edit Profile</Text>
        </Pressable>
      </View>

      {/* Stats Row */}
      <View style={styles.statsContainer}>
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>
              {(user.reviewCount ?? 0) > 0
                ? typeof user.rating === "number"
                  ? user.rating.toFixed(1)
                  : "—"
                : "N/A"}
            </Text>
            <Text style={styles.statLabel}>
              {(user.reviewCount ?? 0) > 0
                ? `${user.reviewCount} review${user.reviewCount === 1 ? "" : "s"}`
                : "Rating"}
            </Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>{user.city || "N/A"}</Text>
            <Text style={styles.statLabel}>Location</Text>
          </View>
        </View>
      </View>

      {/* Menu Section */}
      <View style={styles.menuSection}>
        {/* Dark Mode Toggle */}
        <Pressable style={styles.menuItem} onPress={toggleTheme}>
          <View style={styles.menuLeft}>
            <Feather name={isDark ? "moon" : "sun"} size={20} color={colors.primary} />
            <Text style={styles.menuText}>Dark Mode</Text>
          </View>
          <Pressable 
            style={[styles.toggle, isDark && styles.toggleActive]}
            onPress={toggleTheme}
          >
            <View style={[styles.toggleCircle, isDark && styles.toggleCircleActive]} />
          </Pressable>
        </Pressable>

        {/* Shop entry — adapts to whether the user already has a shop. The
            label and route both flex by status so the user always lands on
            the right next step (apply / status / dashboard). */}
        <Pressable
          style={styles.menuItem}
          onPress={() => {
            // Task #265 — admins (Task #256) can own multiple shops.
            // Always route admins through the picker so the choice is
            // never blocked on whether an owned-shops fetch has
            // resolved yet (avoids the loading-race where a fast tap
            // would fall back to "latest shop" routing). The picker
            // auto-redirects when the caller owns exactly one shop
            // (see picker.tsx), so single-shop admins keep their
            // effective one-tap UX. Non-admins max out at one shop
            // and skip the picker entirely.
            if (user.isAdmin) {
              router.push("/shop/picker" as never);
              return;
            }
            if (!shop) {
              router.push("/shop/onboarding");
            } else if (shop.status === "approved") {
              router.push("/shop/dashboard");
            } else {
              router.push("/shop/status");
            }
          }}
        >
          <View style={styles.menuLeft}>
            <Feather name="briefcase" size={20} color={colors.primary} />
            <Text style={styles.menuText}>
              {!shop
                ? "Switch to Shop"
                : shop.status === "approved"
                ? "Open My Shop"
                : shop.status === "rejected"
                ? "Resubmit Shop"
                : shop.status === "suspended"
                ? "Shop Suspended"
                : "Shop Application"}
            </Text>
          </View>
          {shop ? (
            <View
              style={[
                styles.shopBadge,
                {
                  backgroundColor:
                    shop.status === "approved"
                      ? colors.primary
                      : shop.status === "rejected" || shop.status === "suspended"
                      ? colors.error
                      : colors.surfaceLight,
                  borderColor:
                    shop.status === "approved" || shop.status === "rejected" || shop.status === "suspended"
                      ? "transparent"
                      : colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.shopBadgeText,
                  {
                    color:
                      shop.status === "approved" ||
                      shop.status === "rejected" ||
                      shop.status === "suspended"
                        ? colors.white
                        : colors.text,
                  },
                ]}
              >
                {shop.status}
              </Text>
            </View>
          ) : (
            <Feather name="chevron-right" size={18} color={colors.textMuted} />
          )}
        </Pressable>

        {/* Public shop discovery — opens the All Shops directory. */}
        <Pressable style={styles.menuItem} onPress={() => router.push("/shops")}>
          <View style={styles.menuLeft}>
            <Feather name="grid" size={20} color={colors.accent} />
            <Text style={styles.menuText}>Browse All Shops</Text>
          </View>
          <Feather name="chevron-right" size={18} color={colors.textMuted} />
        </Pressable>

        {/* My Listings */}
        <Pressable style={styles.menuItem} onPress={() => router.push("/my-listings")}>
          <View style={styles.menuLeft}>
            <Feather name="shopping-bag" size={20} color={colors.accent} />
            <Text style={styles.menuText}>My Listings</Text>
          </View>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{user.listingsCount}</Text>
          </View>
        </Pressable>

        {/* Saved */}
        <Pressable style={styles.menuItem} onPress={() => router.push("/(tabs)/saved")}>
          <View style={styles.menuLeft}>
            <Feather name="heart" size={20} color={colors.accent} />
            <Text style={styles.menuText}>Saved</Text>
          </View>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{user.savedCount ?? 0}</Text>
          </View>
        </Pressable>

        {/* Verify Account */}
        <Pressable
          style={styles.menuItem}
          onPress={() =>
            user.isVerified
              ? Alert.alert("Account Verified", "Your account is already verified. Buyers and sellers can see your verified badge.")
              : Alert.alert("Verify Account", "Complete identity verification to build trust with buyers and sellers.")
          }
        >
          <View style={styles.menuLeft}>
            <Feather name="shield" size={20} color={colors.accent} />
            <Text style={styles.menuText}>Verify Account</Text>
          </View>
          {user.isVerified ? (
            <View style={styles.verifiedRowBadge}>
              <Feather name="check-circle" size={12} color={colors.accent} />
              <Text style={styles.verifiedRowBadgeText}>Verified</Text>
            </View>
          ) : (
            <View style={styles.notVerifiedBadge}>
              <Text style={styles.notVerifiedText}>Not verified</Text>
            </View>
          )}
        </Pressable>

        {/* Admin entry — only rendered for marketplace admins (Task #239).
            The server still re-checks on every admin endpoint, so this is
            purely a UX gate so non-admins never see the entry point. */}
        {user.isAdmin ? (
          <Pressable
            style={styles.menuItem}
            // expo-router typed routes haven't been regenerated to include
            // /admin yet (typegen runs on `expo start`); cast keeps the
            // call site honest until the next typegen pass picks it up.
            onPress={() => router.push("/admin" as never)}
          >
            <View style={styles.menuLeft}>
              <Feather name="shield" size={20} color={colors.primary} />
              <Text style={styles.menuText}>Admin</Text>
            </View>
            <Feather name="chevron-right" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}

        {/* Task #256 — admins are allowed to own multiple shops, so we
            surface a dedicated "Apply for another shop" entry that opens
            the apply screen in fresh-application mode (?fresh=1) instead
            of the edit/dashboard branch the regular shop entry routes
            into. Non-admins never see this row, and the server still
            re-checks `isAdmin` before bypassing the one-shop cap. */}
        {user.isAdmin ? (
          <Pressable
            style={styles.menuItem}
            onPress={() => router.push("/shop/apply?fresh=1" as never)}
          >
            <View style={styles.menuLeft}>
              <Feather name="plus-square" size={20} color={colors.primary} />
              <Text style={styles.menuText}>Apply for another shop</Text>
            </View>
            <Feather name="chevron-right" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}

        {/* Settings */}
        <Pressable style={styles.menuItem} onPress={() => router.push("/settings")}>
          <View style={styles.menuLeft}>
            <Feather name="settings" size={20} color={colors.accent} />
            <Text style={styles.menuText}>Settings</Text>
          </View>
          <Feather name="chevron-right" size={18} color={colors.textMuted} />
        </Pressable>

      </View>

      {/* Help & Support & About Section */}
      <View style={styles.menuSection}>
        <Pressable style={styles.menuItem} onPress={() => Alert.alert("Help & Support", "Need help? Email us at support@kufa.com.na")}>
          <View style={styles.menuLeft}>
            <Feather name="help-circle" size={20} color={colors.accent} />
            <Text style={styles.menuText}>Help & Support</Text>
          </View>
        </Pressable>

        <Pressable style={[styles.menuItem, styles.menuItem_last]} onPress={() => Alert.alert("About KUFA", "KUFA is Namibia's leading peer-to-peer marketplace for buying, selling, and trading goods and services locally.")}>
          <View style={styles.menuLeft}>
            <Feather name="info" size={20} color={colors.accent} />
            <Text style={styles.menuText}>About KUFA</Text>
          </View>
        </Pressable>
      </View>

      {/* Logout Button */}
      <Pressable style={styles.logoutButton} onPress={handleLogout}>
        <Feather name="log-out" size={20} color={colors.error} />
        <Text style={styles.logoutText}>Logout</Text>
      </Pressable>
      </ScrollView>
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
  authPrompt: {
    alignItems: "center",
    paddingHorizontal: 32,
    gap: 16,
  },
  authIconWrap: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
  },
  authTitle: {
    fontSize: 24,
    fontFamily: "Inter_700Bold",
    color: c.text,
  },
  authSubtitle: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.textSecondary,
    textAlign: "center",
    lineHeight: 22,
  },
  signInButton: {
    backgroundColor: c.primary,
    paddingHorizontal: 52,
    paddingVertical: 15,
    borderRadius: 14,
    marginTop: 8,
  },
  signInButtonText: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  registerText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.textSecondary,
  },
  registerLink: {
    color: c.primary,
    fontFamily: "Inter_600SemiBold",
  },
  profileHeader: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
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
    alignItems: "center",
    justifyContent: "center",
  },
  headerBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: "Inter_700Bold",
    color: c.white,
  },
  editButton: {
    backgroundColor: "#F4AB74",
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: "center",
    borderWidth: 0,
  },
  editButtonText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: isDark ? "#171C1B" : "#FBFFFF",
  },
  badge: {
    backgroundColor: c.accentMuted,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  badgeText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: c.accent,
  },
  toggle: {
    width: 50,
    height: 28,
    borderRadius: 14,
    backgroundColor: c.borderLight,
    justifyContent: "center",
    paddingHorizontal: 2,
  },
  toggleActive: {
    backgroundColor: "#6DB5C7",
  },
  toggleCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: c.white,
    alignSelf: "flex-start",
  },
  toggleCircleActive: {
    alignSelf: "flex-end",
  },
  profileInfo: {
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
    padding: 2,
  },
  joinDate: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  statsContainer: {
    marginHorizontal: 16,
  },
  statsRow: {
    flexDirection: "row",
    backgroundColor: isDark ? "#242928" : c.white,
    borderRadius: 16,
    padding: 16,
    marginTop: 4,
  },
  stat: {
    flex: 1,
    alignItems: "center",
    gap: 4,
  },
  statValue: {
    fontSize: 18,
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
  menuSection: {
    marginTop: 16,
    marginHorizontal: 16,
    backgroundColor: isDark ? "#242928" : c.white,
    borderRadius: 16,
    overflow: "hidden",
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  menuItem_last: {
    borderBottomWidth: 0,
  },
  menuLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
  },
  menuText: {
    fontSize: 15,
    fontFamily: "Inter_500Medium",
    color: c.text,
  },
  verifyNotice: {
    backgroundColor: c.primaryMuted,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginRight: 8,
  },
  verifyNoticeText: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
    color: c.primary,
  },
  notVerifiedBadge: {
    backgroundColor: c.errorMuted,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  notVerifiedText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: c.error,
  },
  verifiedRowBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: c.accentMuted,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  verifiedRowBadgeText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: c.accent,
  },
  shopBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  shopBadgeText: {
    fontSize: 11,
    fontFamily: "Inter_600SemiBold",
    textTransform: "capitalize",
  },
  logoutButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 24,
    marginHorizontal: 16,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.error,
    backgroundColor: isDark ? "#242928" : undefined,
  },
  logoutText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: c.error,
  },
});
