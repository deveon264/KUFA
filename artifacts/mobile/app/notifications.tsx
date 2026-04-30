import React, { useMemo, useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  Pressable,
  Platform,
  ActivityIndicator,
  RefreshControl,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetNotifications,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
  getGetNotificationsQueryKey,
  getGetNotificationsUnreadCountQueryKey,
} from "@workspace/api-client-react";
import type { AppNotification } from "@workspace/api-client-react";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";

const LIGHT_TYPE_CONFIG: Record<string, { icon: any; color: string; bg: string }> = {
  rating:       { icon: "star",           color: "#F5A623", bg: "#FFF8EC" },
  system:       { icon: "info",           color: "#4A9FA0", bg: "#EEF7F7" },
  safety:       { icon: "shield",         color: "#E05C5C", bg: "#FEF2F2" },
  promotion:    { icon: "zap",            color: "#7C5CBF", bg: "#F3F0FB" },
  recommendation: { icon: "trending-up",  color: "#27AE60", bg: "#EEF9F2" },
};

const DARK_TYPE_CONFIG: Record<string, { icon: any; color: string; bg: string }> = {
  rating:       { icon: "star",           color: "#F5A623", bg: "#3D3020" },
  system:       { icon: "info",           color: "#6DB5C7", bg: "#1E3535" },
  safety:       { icon: "shield",         color: "#E05C5C", bg: "#3D1F1F" },
  promotion:    { icon: "zap",            color: "#7C5CBF", bg: "#2D2040" },
  recommendation: { icon: "trending-up",  color: "#27AE60", bg: "#1F3D25" },
};

function getTypeConfig(type: string, colors: { primary: string; surface: string }, isDark: boolean) {
  const config = isDark ? DARK_TYPE_CONFIG : LIGHT_TYPE_CONFIG;
  return config[type] ?? { icon: "bell", color: colors.primary, bg: colors.surface };
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function NotificationRow({
  item,
  expanded,
  onPress,
}: {
  item: AppNotification;
  expanded: boolean;
  onPress: (id: number) => void;
}) {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const cfg = getTypeConfig(item.type, colors, isDark);

  return (
    <Pressable
      style={({ pressed }) => [
        styles.row,
        !item.isRead && styles.rowUnread,
        pressed && { opacity: 0.75 },
      ]}
      onPress={() => onPress(item.id)}
    >
      <View style={[styles.iconWrap, { backgroundColor: cfg.bg }]}>
        <Feather name={cfg.icon as any} size={20} color={cfg.color} />
      </View>

      <View style={styles.rowContent}>
        <View style={styles.rowTop}>
          <Text style={[styles.rowTitle, !item.isRead && styles.rowTitleUnread]} numberOfLines={expanded ? undefined : 1}>
            {item.title}
          </Text>
          <Text style={styles.rowTime}>{timeAgo(item.createdAt)}</Text>
        </View>
        <Text style={styles.rowBody} numberOfLines={expanded ? undefined : 3}>
          {item.body}
        </Text>
        {expanded && (
          <Text style={styles.tapHint}>Tap to collapse</Text>
        )}
      </View>

      {!item.isRead && <View style={styles.unreadDot} />}
    </Pressable>
  );
}

export default function NotificationsScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const [expandedId, setExpandedId] = useState<number | null>(null);

  const {
    data: notificationsData,
    isLoading: loading,
    isRefetching: refreshing,
    refetch,
  } = useGetNotifications({ query: { enabled: !!token } });

  const notifications = useMemo<AppNotification[]>(() => {
    const items = notificationsData?.notifications ?? [];
    return [...items].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [notificationsData]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const markReadMutation = useMarkNotificationRead();
  const markAllReadMutation = useMarkAllNotificationsRead();
  const markingAll = markAllReadMutation.isPending;

  const onRefresh = async () => {
    await refetch();
  };

  const invalidateNotifications = () => {
    queryClient.invalidateQueries({ queryKey: getGetNotificationsQueryKey() });
    queryClient.invalidateQueries({
      queryKey: getGetNotificationsUnreadCountQueryKey(),
    });
  };

  const handlePress = async (id: number) => {
    setExpandedId((prev) => (prev === id ? null : id));

    const notification = notifications.find((n) => n.id === id);
    if (notification && !notification.isRead) {
      // Optimistic local update
      queryClient.setQueryData<{ notifications: AppNotification[] }>(
        getGetNotificationsQueryKey(),
        (old) => {
          if (!old?.notifications) return old;
          return {
            ...old,
            notifications: old.notifications.map((n) =>
              n.id === id ? { ...n, isRead: true } : n,
            ),
          };
        },
      );
      try {
        await markReadMutation.mutateAsync({ id });
      } catch {
        // rollback handled by refetch
      } finally {
        invalidateNotifications();
      }
    }
  };

  const markAllRead = async () => {
    if (unreadCount === 0) return;
    queryClient.setQueryData<{ notifications: AppNotification[] }>(
      getGetNotificationsQueryKey(),
      (old) => {
        if (!old?.notifications) return old;
        return {
          ...old,
          notifications: old.notifications.map((n) => ({ ...n, isRead: true })),
        };
      },
    );
    try {
      await markAllReadMutation.mutateAsync();
    } catch {
      // rollback handled by refetch
    } finally {
      invalidateNotifications();
    }
  };

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.navBar, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Feather name="arrow-left" size={22} color={colors.white} />
        </Pressable>
        <Text style={styles.navTitle}>Notifications</Text>
        <Pressable
          style={styles.markAllBtn}
          onPress={markAllRead}
          disabled={unreadCount === 0 || markingAll}
        >
          {markingAll ? (
            <ActivityIndicator size="small" color={colors.white} />
          ) : (
            <Text style={styles.markAllText}>
              Mark all read
            </Text>
          )}
        </Pressable>
      </LinearGradient>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#F49B4D" />
        </View>
      ) : (
        <FlatList
          data={notifications}
          keyExtractor={(item) => item.id.toString()}
          renderItem={({ item }) => <NotificationRow item={item} expanded={expandedId === item.id} onPress={handlePress} />}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: insets.bottom + 24 },
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor="#F49B4D"
              colors={["#F49B4D"]}
            />
          }
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <View style={styles.emptyIconWrap}>
                <Feather name="bell-off" size={40} color={colors.textMuted} />
              </View>
              <Text style={styles.emptyTitle}>No notifications yet</Text>
              <Text style={styles.emptySubtitle}>
                You'll be notified about ratings, account changes, and important safety tips here.
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const createStyles = (c: ColorPalette, isDark: boolean) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  navBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  backBtn: {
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
  markAllBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    minWidth: 80,
    alignItems: "center",
    justifyContent: "center",
    ...(isDark ? {
      backgroundColor: "rgba(58,67,64,0.6)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.15)",
      borderRadius: 14,
    } : {
      backgroundColor: "rgba(255,255,255,0.15)",
      borderRadius: 14,
    }),
  },
  markAllText: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  listContent: {
    paddingTop: 0,
    flexGrow: 0,
  },
  separator: {
    height: 1,
    backgroundColor: c.border,
    marginLeft: 72,
  },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  rowUnread: {
    backgroundColor: c.accentMuted,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  rowContent: {
    flex: 1,
    gap: 4,
  },
  rowTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  rowTitle: {
    fontSize: 14,
    fontFamily: "Inter_500Medium",
    color: c.textSecondary,
    flex: 1,
  },
  rowTitleUnread: {
    fontFamily: "Inter_600SemiBold",
    color: c.text,
  },
  rowTime: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    flexShrink: 0,
  },
  rowBody: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: c.textSecondary,
    lineHeight: 19,
  },
  tapHint: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    marginTop: 4,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: c.accent,
    marginTop: 6,
    flexShrink: 0,
  },
  emptyState: {
    alignItems: "center",
    paddingTop: 80,
    paddingHorizontal: 40,
    gap: 12,
  },
  emptyIconWrap: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 17,
    fontFamily: "Inter_600SemiBold",
    color: c.text,
  },
  emptySubtitle: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    textAlign: "center",
    lineHeight: 21,
  },
});
