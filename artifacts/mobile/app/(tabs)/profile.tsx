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
import { LinearGradient } from "expo-linear-gradient";

import Colors from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const { user, token, logout, refreshProfile } = useAuth();
  const [darkMode, setDarkMode] = useState(false);

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  useFocusEffect(
    useCallback(() => {
      if (token) refreshProfile();
    }, [token, refreshProfile])
  );

  const toggleDarkMode = () => {
    setDarkMode(!darkMode);
  };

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
      {/* Gradient Header */}
      <LinearGradient
        colors={Colors.dark.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.headerBar, { paddingTop: insets.top + webTopInset + 12 }]}
      >
        <Pressable onPress={() => router.back()}>
          <Feather name="arrow-left" size={24} color={Colors.dark.white} />
        </Pressable>
        <Text style={styles.headerTitle}>Profile</Text>
        <View style={{ width: 24 }} />
      </LinearGradient>

      {/* Avatar & User Info */}
      <View style={styles.profileHeader}>
        <View style={styles.avatarSection}>
          {user.profilePhoto ? (
            <Image source={{ uri: user.profilePhoto }} style={styles.avatar} />
          ) : (
            <LinearGradient
              colors={Colors.dark.gradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.avatarPlaceholder}
            >
              <Feather name="user" size={36} color={Colors.dark.white} />
            </LinearGradient>
          )}
          <View style={styles.profileInfo}>
            <View style={styles.nameRow}>
              <Text style={styles.name}>{user.name}</Text>
              {user.isVerified && (
                <View style={styles.verifiedBadge}>
                  <Feather name="check" size={12} color={Colors.dark.white} />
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
            <Text style={styles.statValue}>{user.listingsCount || 0}</Text>
            <Text style={styles.statLabel}>Listings</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>N/A</Text>
            <Text style={styles.statLabel}>Rating</Text>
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
        {/* My Listings */}
        <Pressable style={styles.menuItem} onPress={() => router.push("/my-listings")}>
          <View style={styles.menuLeft}>
            <Feather name="shopping-bag" size={20} color={Colors.dark.accent} />
            <Text style={styles.menuText}>My Listings</Text>
          </View>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{user.listingsCount}</Text>
          </View>
        </Pressable>

        {/* Verify Account */}
        <Pressable style={styles.menuItem} onPress={() => Alert.alert("Verify Account", "Complete identity verification to build trust with buyers and sellers.")}>
          <View style={styles.menuLeft}>
            <Feather name="shield" size={20} color={Colors.dark.accent} />
            <Text style={styles.menuText}>Verify Account</Text>
          </View>
          {!user.isVerified && (
            <View style={styles.notVerifiedBadge}>
              <Text style={styles.notVerifiedText}>Not verified</Text>
            </View>
          )}
        </Pressable>

        {/* Favorites */}
        <Pressable style={styles.menuItem} onPress={() => router.push("/(tabs)/saved")}>
          <View style={styles.menuLeft}>
            <Feather name="heart" size={20} color={Colors.dark.accent} />
            <Text style={styles.menuText}>Favorites</Text>
          </View>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>12</Text>
          </View>
        </Pressable>

        {/* Settings */}
        <Pressable style={styles.menuItem}>
          <View style={styles.menuLeft}>
            <Feather name="settings" size={20} color={Colors.dark.accent} />
            <Text style={styles.menuText}>Settings</Text>
          </View>
        </Pressable>
      </View>

      {/* Help & Support & About Section */}
      <View style={styles.menuSection}>
        <Pressable style={styles.menuItem} onPress={() => Alert.alert("Help & Support", "Need help? Email us at support@kufa.com.na")}>
          <View style={styles.menuLeft}>
            <Feather name="help-circle" size={20} color={Colors.dark.accent} />
            <Text style={styles.menuText}>Help & Support</Text>
          </View>
        </Pressable>

        <Pressable style={[styles.menuItem, styles.menuItem_last]} onPress={() => Alert.alert("About KUFA", "KUFA is Namibia's leading peer-to-peer marketplace for buying, selling, and trading goods and services locally.")}>
          <View style={styles.menuLeft}>
            <Feather name="info" size={20} color={Colors.dark.accent} />
            <Text style={styles.menuText}>About KUFA</Text>
          </View>
        </Pressable>
      </View>

      {/* Dark Mode Toggle Section */}
      <View style={styles.menuSection}>
        <Pressable style={[styles.menuItem, styles.menuItem_last]} onPress={toggleDarkMode}>
          <View style={styles.menuLeft}>
            <Feather name={darkMode ? "moon" : "sun"} size={20} color={Colors.dark.accent} />
            <Text style={styles.menuText}>Dark Mode</Text>
          </View>
          <Pressable 
            style={[styles.toggle, darkMode && styles.toggleActive]}
            onPress={toggleDarkMode}
          >
            <View style={[styles.toggleCircle, darkMode && styles.toggleCircleActive]} />
          </Pressable>
        </Pressable>
      </View>

      {/* Logout Button */}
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
    backgroundColor: "#F0F0F0",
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
    color: Colors.dark.white,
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
    paddingTop: 16,
    paddingBottom: 20,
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
    color: Colors.dark.white,
  },
  editButton: {
    backgroundColor: Colors.dark.primary,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 12,
  },
  editButtonText: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.white,
  },
  badge: {
    backgroundColor: "#E8F5F5",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  badgeText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.accent,
  },
  toggle: {
    width: 50,
    height: 28,
    borderRadius: 14,
    backgroundColor: "#E0E0E0",
    justifyContent: "center",
    paddingHorizontal: 2,
  },
  toggleActive: {
    backgroundColor: Colors.dark.primary,
  },
  toggleCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: Colors.dark.white,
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
    color: Colors.dark.text,
  },
  verifiedBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: Colors.dark.primary,
    alignItems: "center",
    justifyContent: "center",
    padding: 2,
  },
  joinDate: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
  statsContainer: {
    marginHorizontal: 16,
  },
  statsRow: {
    flexDirection: "row",
    backgroundColor: Colors.dark.white,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E0E0E0",
    marginTop: 12,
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
    backgroundColor: Colors.dark.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#E0E0E0",
    overflow: "hidden",
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#F0F0F0",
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
  notVerifiedBadge: {
    backgroundColor: "#FFE8E8",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  notVerifiedText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.error,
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
