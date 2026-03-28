import { Tabs, router } from "expo-router";
import { Feather } from "@expo/vector-icons";
import React, { useState, useEffect, useRef } from "react";
import { Platform, StyleSheet, View, Text, AppState } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useColors } from "@/context/ThemeContext";
import { useAuth } from "@/context/AuthContext";
import { API_BASE } from "@/constants/api";

function MessageIcon({ color, size }: { color: string; size: number }) {
  const { token } = useAuth();
  const colors = useColors();
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (!token) return;

    let cancelled = false;
    const fetchUnread = async () => {
      try {
        const res = await fetch(`${API_BASE}/messages/unread-count`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok && !cancelled) {
          const data = await res.json();
          setUnreadCount(data.unreadCount || 0);
        }
      } catch {}
    };
    fetchUnread();
    const interval = setInterval(fetchUnread, 15000);

    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") fetchUnread();
    });

    return () => {
      cancelled = true;
      clearInterval(interval);
      subscription.remove();
    };
  }, [token]);

  return (
    <View>
      <Feather name="message-circle" size={size || 22} color={color} />
      {unreadCount > 0 && (
        <View style={[badgeStyles.badge, { borderColor: colors.tabBar }]}>
          <Text style={badgeStyles.badgeText}>
            {unreadCount > 99 ? "99+" : unreadCount}
          </Text>
        </View>
      )}
    </View>
  );
}

const badgeStyles = StyleSheet.create({
  badge: {
    position: "absolute",
    top: -4,
    right: -8,
    backgroundColor: "#E53935",
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
    borderWidth: 1.5,
  },
  badgeText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontFamily: "Inter_700Bold",
    lineHeight: 12,
  },
});

export default function TabLayout() {
  const isWeb = Platform.OS === "web";
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const bottomPadding = isWeb ? 10 : Math.max(insets.bottom, 4);

  return (
    <Tabs
      screenOptions={{
        freezeOnBlur: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        headerShown: false,
        tabBarStyle: {
          backgroundColor: colors.tabBar,
          borderTopColor: "transparent",
          borderTopWidth: 0,
          height: 56 + bottomPadding,
          paddingBottom: bottomPadding,
          paddingTop: 6,
          ...(Platform.OS === "web"
            ? { boxShadow: "0 -2px 16px rgba(0,0,0,0.06)" }
            : {
                shadowColor: "#000",
                shadowOffset: { width: 0, height: -2 },
                shadowOpacity: 0.06,
                shadowRadius: 16,
                elevation: 8,
              }),
        },
        tabBarLabelStyle: {
          fontFamily: "Inter_500Medium",
          fontSize: 11,
          marginTop: 0,
        },
        tabBarIconStyle: {
          marginBottom: 0,
        },
        tabBarBackground: () => (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.tabBar }]} />
        ),
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarIcon: ({ color, size }) => (
            <Feather name="home" size={size || 22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          href: null,
        }}
      />
      <Tabs.Screen
        name="saved"
        options={{
          title: "Saved",
          tabBarIcon: ({ color, size }) => (
            <Feather name="heart" size={size || 22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="list"
        listeners={{
          tabPress: (e) => {
            e.preventDefault();
            router.push("/post");
          },
        }}
        options={{
          title: "List",
          tabBarIcon: () => (
            <View style={{ alignItems: "center", marginBottom: 24 }}>
              <View style={{
                width: 54,
                height: 54,
                borderRadius: 27,
                backgroundColor: colors.primary,
                alignItems: "center",
                justifyContent: "center",
                shadowColor: colors.primary,
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.35,
                shadowRadius: 8,
                elevation: 6,
              }}>
                <Feather name="plus-circle" size={30} color={colors.white} />
              </View>
              <Text style={{ fontSize: 11, fontFamily: "Inter_500Medium", color: colors.primary, marginTop: 4 }}>
                Post
              </Text>
            </View>
          ),
          tabBarLabel: () => null,
        }}
      />
      <Tabs.Screen
        name="messages"
        options={{
          title: "Messages",
          tabBarIcon: ({ color, size }) => (
            <MessageIcon color={color} size={size || 22} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ color, size }) => (
            <Feather name="user" size={size || 22} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
