import React, { useState, useCallback } from "react";
import {
  StyleSheet,
  Text,
  View,
  Pressable,
  ScrollView,
  Platform,
  Alert,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import Colors from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const { user, token, logout, refreshProfile } = useAuth();

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  useFocusEffect(
    useCallback(() => {
      if (token) refreshProfile();
    }, [token, refreshProfile])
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
          <View style={styles.authIconWrap}>
            <Feather name="user" size={48} color={Colors.dark.textMuted} />
          </View>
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

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: insets.bottom + webBottomInset + 80 }}
    >
      <View style={[styles.profileHeader, { paddingTop: insets.top + webTopInset + 20 }]}>
        <View style={styles.avatarSection}>
          {user.profilePhoto ? (
            <Image source={{ uri: user.profilePhoto }} style={styles.avatar} />
          ) : (
            <View style={styles.avatarPlaceholder}>
              <Feather name="user" size={36} color={Colors.dark.textMuted} />
            </View>
          )}
          <View style={styles.profileInfo}>
            <View style={styles.nameRow}>
              <Text style={styles.name}>{user.name}</Text>
              {user.isVerified && (
                <View style={styles.verifiedBadge}>
                  <Feather name="check" size={12} color={Colors.dark.background} />
                </View>
              )}
            </View>
            <Text style={styles.joinDate}>Joined {joinDate}</Text>
          </View>
        </View>

        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{user.listingsCount}</Text>
            <Text style={styles.statLabel}>Listings</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>
              {user.rating ? user.rating.toFixed(1) : "N/A"}
            </Text>
            <Text style={styles.statLabel}>Rating</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>{user.city || "N/A"}</Text>
            <Text style={styles.statLabel}>Location</Text>
          </View>
        </View>
      </View>

      <View style={styles.menuSection}>
        <Pressable style={styles.menuItem} onPress={() => router.push("/my-listings")}>
          <View style={styles.menuLeft}>
            <Feather name="package" size={20} color={Colors.dark.primary} />
            <Text style={styles.menuText}>My Listings</Text>
          </View>
          <Feather name="chevron-right" size={20} color={Colors.dark.textMuted} />
        </Pressable>
        <Pressable style={styles.menuItem} onPress={() => router.push("/edit-profile")}>
          <View style={styles.menuLeft}>
            <Feather name="edit-3" size={20} color={Colors.dark.primary} />
            <Text style={styles.menuText}>Edit Profile</Text>
          </View>
          <Feather name="chevron-right" size={20} color={Colors.dark.textMuted} />
        </Pressable>
        <Pressable style={styles.menuItem} onPress={() => Alert.alert("Verify Account", "Account verification is coming soon. You'll be able to verify your identity to build trust with buyers.")}>
          <View style={styles.menuLeft}>
            <Feather name="shield" size={20} color={Colors.dark.primary} />
            <Text style={styles.menuText}>Verify Account</Text>
          </View>
          {!user.isVerified && (
            <View style={styles.verifyNotice}>
              <Text style={styles.verifyNoticeText}>Not verified</Text>
            </View>
          )}
          <Feather name="chevron-right" size={20} color={Colors.dark.textMuted} />
        </Pressable>
        <Pressable style={styles.menuItem} onPress={() => Alert.alert("Boost Listings", "Listing boosting is coming soon. You'll be able to promote your listings for more visibility.")}>
          <View style={styles.menuLeft}>
            <Feather name="star" size={20} color={Colors.dark.primary} />
            <Text style={styles.menuText}>Boost Listings</Text>
          </View>
          <Feather name="chevron-right" size={20} color={Colors.dark.textMuted} />
        </Pressable>
      </View>

      <View style={styles.menuSection}>
        <Pressable style={styles.menuItem} onPress={() => Alert.alert("Help & Support", "Need help? Email us at support@kufa.com.na")}>
          <View style={styles.menuLeft}>
            <Feather name="help-circle" size={20} color={Colors.dark.textSecondary} />
            <Text style={styles.menuText}>Help & Support</Text>
          </View>
          <Feather name="chevron-right" size={20} color={Colors.dark.textMuted} />
        </Pressable>
        <Pressable style={styles.menuItem} onPress={() => Alert.alert("About KUFA", "KUFA is Namibia's marketplace for buying, selling, and finding services.\n\nVersion 1.0.0")}>
          <View style={styles.menuLeft}>
            <Feather name="info" size={20} color={Colors.dark.textSecondary} />
            <Text style={styles.menuText}>About KUFA</Text>
          </View>
          <Feather name="chevron-right" size={20} color={Colors.dark.textMuted} />
        </Pressable>
      </View>

      <Pressable style={styles.logoutButton} onPress={handleLogout}>
        <Feather name="log-out" size={20} color={Colors.dark.error} />
        <Text style={styles.logoutText}>Logout</Text>
      </Pressable>
    </ScrollView>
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
  },
  authPrompt: {
    alignItems: "center",
    paddingHorizontal: 32,
    gap: 16,
  },
  authIconWrap: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: Colors.dark.surface,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
  },
  authTitle: {
    fontSize: 24,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.text,
  },
  authSubtitle: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textSecondary,
    textAlign: "center",
    lineHeight: 22,
  },
  signInButton: {
    backgroundColor: Colors.dark.primary,
    paddingHorizontal: 48,
    paddingVertical: 14,
    borderRadius: 12,
    marginTop: 8,
  },
  signInButtonText: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.background,
  },
  registerText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textSecondary,
  },
  registerLink: {
    color: Colors.dark.primary,
    fontFamily: "Inter_600SemiBold",
  },
  profileHeader: {
    paddingHorizontal: 16,
    paddingBottom: 20,
    gap: 20,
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
    backgroundColor: Colors.dark.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: Colors.dark.border,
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
    color: Colors.dark.text,
  },
  verifiedBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: Colors.dark.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  joinDate: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
  statsRow: {
    flexDirection: "row",
    backgroundColor: Colors.dark.surface,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  stat: {
    flex: 1,
    alignItems: "center",
    gap: 4,
  },
  statValue: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.text,
  },
  statLabel: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
  statDivider: {
    width: 1,
    backgroundColor: Colors.dark.border,
  },
  menuSection: {
    marginTop: 16,
    marginHorizontal: 16,
    backgroundColor: Colors.dark.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    overflow: "hidden",
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.dark.border,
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
    color: Colors.dark.text,
  },
  verifyNotice: {
    backgroundColor: Colors.dark.primaryMuted,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginRight: 8,
  },
  verifyNoticeText: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.primary,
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
    borderColor: Colors.dark.error,
  },
  logoutText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.error,
  },
});
