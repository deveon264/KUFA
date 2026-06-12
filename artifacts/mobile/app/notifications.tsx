import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  Pressable,
  Platform,
  ActivityIndicator,
  RefreshControl,
  Alert,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { Swipeable } from "react-native-gesture-handler";
import { useQueryClient } from "@tanstack/react-query";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  useGetNotifications,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
  useMarkNotificationsUnread,
  useUpdateNotificationPreference,
  getGetNotificationsQueryKey,
  getGetNotificationsUnreadCountQueryKey,
  getGetNotificationPreferencesQueryKey,
} from "@workspace/api-client-react";
import type { AppNotification } from "@workspace/api-client-react";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { PUSH_TOKEN_STORAGE_KEY } from "@/lib/pushNotifications";
import {
  NOT_MUTABLE,
  getCategoryForNotificationType,
  getNavigateCategoryForNotificationType,
} from "@/lib/notificationCategoryMap";

const LIGHT_TYPE_CONFIG: Record<string, { icon: any; color: string; bg: string }> = {
  rating:       { icon: "star",           color: "#F5A623", bg: "#FFF8EC" },
  system:       { icon: "info",           color: "#4A9FA0", bg: "#EEF7F7" },
  safety:       { icon: "shield",         color: "#E05C5C", bg: "#FEF2F2" },
  promotion:    { icon: "zap",            color: "#7C5CBF", bg: "#F3F0FB" },
  recommendation: { icon: "trending-up",  color: "#27AE60", bg: "#EEF9F2" },
  "shop:warning": { icon: "alert-triangle", color: "#D97706", bg: "#FFF7EB" },
};

const DARK_TYPE_CONFIG: Record<string, { icon: any; color: string; bg: string }> = {
  rating:       { icon: "star",           color: "#F5A623", bg: "#3D3020" },
  system:       { icon: "info",           color: "#6DB5C7", bg: "#1E3535" },
  safety:       { icon: "shield",         color: "#E05C5C", bg: "#3D1F1F" },
  promotion:    { icon: "zap",            color: "#7C5CBF", bg: "#2D2040" },
  recommendation: { icon: "trending-up",  color: "#27AE60", bg: "#1F3D25" },
  "shop:warning": { icon: "alert-triangle", color: "#F59E0B", bg: "#3D3020" },
};

function getTypeConfig(type: string, colors: { primary: string; surface: string }, isDark: boolean) {
  const config = isDark ? DARK_TYPE_CONFIG : LIGHT_TYPE_CONFIG;
  return config[type] ?? { icon: "bell", color: colors.primary, bg: colors.surface };
}

function openNotificationPreferences(category: string | null) {
  if (category) {
    router.push({
      pathname: "/notification-preferences",
      params: { category },
    });
  } else {
    router.push("/notification-preferences");
  }
}

const CATEGORY_LABEL: Record<string, string> = {
  messages: "Messages",
  ratings: "Ratings & reviews",
  recommendations: "Recommendations",
  safety_tips: "Safety tips",
  admin: "Announcements from KUFA",
};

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
  onLongPress,
  onManageInSettings,
}: {
  item: AppNotification;
  expanded: boolean;
  onPress: (id: number) => void;
  onLongPress: (item: AppNotification) => void;
  onManageInSettings: (item: AppNotification) => void;
}) {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const cfg = getTypeConfig(item.type, colors, isDark);
  const swipeableRef = useRef<Swipeable>(null);

  const renderRightActions = () => (
    <Pressable
      style={({ pressed }) => [
        styles.swipeAction,
        pressed && { opacity: 0.85 },
      ]}
      accessibilityRole="button"
      accessibilityLabel={`Mute ${item.title}`}
      onPress={() => {
        swipeableRef.current?.close();
        onLongPress(item);
      }}
    >
      <Feather name="bell-off" size={20} color="#FFFFFF" />
      <Text style={styles.swipeActionText}>Mute</Text>
    </Pressable>
  );

  return (
    <Swipeable
      ref={swipeableRef}
      renderRightActions={renderRightActions}
      friction={2}
      rightThreshold={40}
      overshootRight={false}
      enableTrackpadTwoFingerGesture
    >
      <Pressable
        style={({ pressed }) => [
          styles.row,
          !item.isRead && styles.rowUnread,
          pressed && { opacity: 0.75 },
        ]}
        onPress={() => onPress(item.id)}
        onLongPress={() => onLongPress(item)}
        delayLongPress={350}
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
            <View style={styles.expandedActions}>
              <Pressable
                onPress={(e) => {
                  // Stop the press from bubbling to the row Pressable, which
                  // would toggle the row collapsed and cancel the navigation.
                  e.stopPropagation?.();
                  onManageInSettings(item);
                }}
                hitSlop={6}
                accessibilityRole="link"
                accessibilityLabel="Manage notifications in Settings"
                style={({ pressed }) => [
                  styles.manageLinkBtn,
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Feather name="settings" size={13} color={colors.accent} />
                <Text style={styles.manageLinkText}>Manage in Settings</Text>
              </Pressable>
              <Text style={styles.tapHint}>
                {Platform.OS === "web"
                  ? "Long-press to mute"
                  : "Swipe left or long-press to mute"}
              </Text>
            </View>
          )}
        </View>

        {!item.isRead && <View style={styles.unreadDot} />}
      </Pressable>
    </Swipeable>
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
  // The snackbar serves two destructive actions on this screen — muting a
  // category and marking every notification read. Modeling the state as a
  // discriminated union keeps the per-action data (push token + category
  // label vs. the list of ids to restore) statically typed and avoids a
  // grab-bag of optional fields.
  type SnackbarState =
    | {
        kind: "mute";
        categoryLabel: string;
        category: string;
        pushToken: string;
        undoing?: boolean;
      }
    | {
        kind: "mark-all-read";
        ids: number[];
        undoing?: boolean;
      };
  const [snackbar, setSnackbar] = useState<SnackbarState | null>(null);
  const snackbarTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showSnackbar = (next: SnackbarState) => {
    if (snackbarTimer.current) clearTimeout(snackbarTimer.current);
    setSnackbar(next);
    snackbarTimer.current = setTimeout(() => {
      setSnackbar(null);
      snackbarTimer.current = null;
    }, 5000);
  };

  useEffect(() => {
    return () => {
      if (snackbarTimer.current) clearTimeout(snackbarTimer.current);
    };
  }, []);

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
  const markUnreadMutation = useMarkNotificationsUnread();
  const updatePreference = useUpdateNotificationPreference();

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

  const muteCategory = async (category: string) => {
    let pushToken: string | null = null;
    try {
      pushToken = await AsyncStorage.getItem(PUSH_TOKEN_STORAGE_KEY);
    } catch {
      pushToken = null;
    }
    if (!pushToken) {
      // No registered device on this user/install — preferences are
      // per-device, so without a token we can't persist a mute. Send the
      // user to the screen that explains this and offers to enable
      // notifications.
      Alert.alert(
        "Notifications aren't set up yet",
        "We can only mute categories on a device that has notifications turned on. Open notification settings to enable them first.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Open settings",
            onPress: () => router.push("/notification-preferences"),
          },
        ],
      );
      return;
    }
    try {
      await updatePreference.mutateAsync({
        data: { pushToken, category, enabled: false },
      });
      // Invalidate the preferences query so the dedicated screen reflects
      // the new value the next time the user visits it.
      queryClient.invalidateQueries({
        queryKey: getGetNotificationPreferencesQueryKey({ pushToken }),
      });
      showSnackbar({
        kind: "mute",
        categoryLabel: CATEGORY_LABEL[category] ?? category,
        category,
        pushToken,
      });
    } catch {
      Alert.alert(
        "Couldn't mute",
        "We couldn't update your notification preferences. Please try again.",
      );
    }
  };

  const undoMute = async (category: string, pushToken: string) => {
    setSnackbar((prev) =>
      prev && prev.kind === "mute" ? { ...prev, undoing: true } : prev,
    );
    try {
      await updatePreference.mutateAsync({
        data: { pushToken, category, enabled: true },
      });
      queryClient.invalidateQueries({
        queryKey: getGetNotificationPreferencesQueryKey({ pushToken }),
      });
      if (snackbarTimer.current) {
        clearTimeout(snackbarTimer.current);
        snackbarTimer.current = null;
      }
      setSnackbar(null);
    } catch {
      setSnackbar((prev) =>
        prev && prev.kind === "mute" ? { ...prev, undoing: false } : prev,
      );
      Alert.alert(
        "Couldn't undo",
        "We couldn't turn these notifications back on. Please try again from notification settings.",
      );
    }
  };

  // Restore unread state on the ids the most recent "Mark all read" tap
  // flipped to read. We optimistically flip them back in the local cache
  // first so the dot/badge re-appears instantly, then call the bulk
  // endpoint. On failure we roll the local cache forward again (back to
  // read) and surface a clear error so the user knows the undo didn't
  // stick. Either way we re-fetch to converge on the server's truth.
  const undoMarkAllRead = async (ids: number[]) => {
    if (ids.length === 0) {
      if (snackbarTimer.current) {
        clearTimeout(snackbarTimer.current);
        snackbarTimer.current = null;
      }
      setSnackbar(null);
      return;
    }
    setSnackbar((prev) =>
      prev && prev.kind === "mark-all-read" ? { ...prev, undoing: true } : prev,
    );
    const idSet = new Set(ids);
    queryClient.setQueryData<{ notifications: AppNotification[] }>(
      getGetNotificationsQueryKey(),
      (old) => {
        if (!old?.notifications) return old;
        return {
          ...old,
          notifications: old.notifications.map((n) =>
            idSet.has(n.id) ? { ...n, isRead: false } : n,
          ),
        };
      },
    );
    try {
      await markUnreadMutation.mutateAsync({
        data: { ids },
      });
      // Re-fetch so the unread-count badge picks the restored state up.
      invalidateNotifications();
      if (snackbarTimer.current) {
        clearTimeout(snackbarTimer.current);
        snackbarTimer.current = null;
      }
      setSnackbar(null);
    } catch {
      // Roll the optimistic restore back: the server still sees these
      // as read, so leaving the local cache as "unread" would lie to
      // the user until the next refetch.
      queryClient.setQueryData<{ notifications: AppNotification[] }>(
        getGetNotificationsQueryKey(),
        (old) => {
          if (!old?.notifications) return old;
          return {
            ...old,
            notifications: old.notifications.map((n) =>
              idSet.has(n.id) ? { ...n, isRead: true } : n,
            ),
          };
        },
      );
      invalidateNotifications();
      setSnackbar((prev) =>
        prev && prev.kind === "mark-all-read"
          ? { ...prev, undoing: false }
          : prev,
      );
      Alert.alert(
        "Couldn't undo",
        "We couldn't restore your unread notifications. Please try again.",
      );
    }
  };

  const confirmMute = (label: string): Promise<boolean> => {
    return new Promise((resolve) => {
      if (Platform.OS === "web") {
        // RN-Web maps Alert.alert to window.alert (single OK button), so
        // use window.confirm for a working two-option prompt.
        const ok = typeof window !== "undefined" && window.confirm
          ? window.confirm(
              `Stop notifications like this?\n\nWe'll mute "${label}" pushes on this device. You can turn them back on in notification settings.`,
            )
          : true;
        resolve(ok);
        return;
      }
      Alert.alert(
        "Stop notifications like this?",
        `We'll mute "${label}" pushes on this device. You can turn them back on in notification settings.`,
        [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          {
            text: "Mute",
            style: "destructive",
            onPress: () => resolve(true),
          },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    });
  };

  const handleManageInSettings = (item: AppNotification) => {
    const category = getNavigateCategoryForNotificationType(item.type);
    openNotificationPreferences(category);
  };

  const handleLongPress = async (item: AppNotification) => {
    const category = getCategoryForNotificationType(item.type);
    if (category === NOT_MUTABLE) {
      Alert.alert(
        "Always-on notification",
        "Account and security alerts can't be muted — you'll keep getting these so we can let you know about important changes to your account.",
      );
      return;
    }
    if (category === null) {
      Alert.alert(
        "Can't mute this notification",
        "This kind of alert isn't tied to a category we can turn off.",
      );
      return;
    }
    const label = CATEGORY_LABEL[category] ?? category;
    const confirmed = await confirmMute(label);
    if (!confirmed) return;
    await muteCategory(category);
  };

  const markAllRead = async () => {
    if (unreadCount === 0) return;
    // Optimistically flip every loaded row. The visible badge update
    // can't wait for the network round-trip without feeling laggy.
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
      // Use the SERVER-returned affectedIds for the undo set (rather
      // than snapshotting the locally-loaded notifications) because
      // `GET /notifications` is capped at 50 rows while the server's
      // `read-all` flips every unread row on the account. Snapshotting
      // locally would silently miss anything outside that page.
      const result = await markAllReadMutation.mutateAsync();
      const affectedIds = result?.affectedIds ?? [];
      // Only offer Undo if there's actually something to restore. If
      // the request failed, we skip the snackbar entirely — the
      // refetch in the `finally` block will resync the read state and
      // a stale "Undo" would point at ids the server still considers
      // unread.
      if (affectedIds.length > 0) {
        showSnackbar({ kind: "mark-all-read", ids: affectedIds });
      }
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
        <View style={styles.navActions}>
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
          <Pressable
            style={styles.settingsBtn}
            onPress={() => router.push("/notification-preferences")}
            accessibilityRole="button"
            accessibilityLabel="Notification settings"
            hitSlop={6}
          >
            <Feather name="settings" size={16} color={colors.white} />
          </Pressable>
        </View>
      </LinearGradient>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#F49B4D" />
        </View>
      ) : (
        <FlatList
          data={notifications}
          keyExtractor={(item) => item.id.toString()}
          renderItem={({ item }) => (
            <NotificationRow
              item={item}
              expanded={expandedId === item.id}
              onPress={handlePress}
              onLongPress={handleLongPress}
              onManageInSettings={handleManageInSettings}
            />
          )}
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

      {snackbar && snackbar.kind === "mute" && (
        <View
          style={[
            styles.snackbar,
            { bottom: insets.bottom + 16 },
          ]}
          accessibilityLiveRegion="polite"
        >
          <Feather name="bell-off" size={16} color={colors.white} />
          <Text style={styles.snackbarText} numberOfLines={2}>
            Muted "{snackbar.categoryLabel}" notifications
          </Text>
          <Pressable
            onPress={() => {
              if (snackbar.undoing) return;
              undoMute(snackbar.category, snackbar.pushToken);
            }}
            hitSlop={10}
            disabled={snackbar.undoing}
            style={styles.snackbarLinkBtn}
            accessibilityRole="button"
            accessibilityLabel={`Undo muting ${snackbar.categoryLabel} notifications`}
          >
            {snackbar.undoing ? (
              <ActivityIndicator size="small" color="#F49B4D" />
            ) : (
              <Text style={styles.snackbarLink}>Undo</Text>
            )}
          </Pressable>
          <Pressable
            onPress={() => {
              const category = snackbar.category;
              if (snackbarTimer.current) clearTimeout(snackbarTimer.current);
              setSnackbar(null);
              openNotificationPreferences(category);
            }}
            hitSlop={10}
            style={styles.snackbarLinkBtn}
          >
            <Text style={styles.snackbarSecondaryLink}>Settings</Text>
          </Pressable>
        </View>
      )}

      {snackbar && snackbar.kind === "mark-all-read" && (
        <View
          style={[
            styles.snackbar,
            { bottom: insets.bottom + 16 },
          ]}
          accessibilityLiveRegion="polite"
        >
          <Feather name="check-circle" size={16} color={colors.white} />
          <Text style={styles.snackbarText} numberOfLines={2}>
            {snackbar.ids.length === 1
              ? "Marked 1 notification as read"
              : `Marked ${snackbar.ids.length} notifications as read`}
          </Text>
          <Pressable
            onPress={() => {
              if (snackbar.undoing) return;
              undoMarkAllRead(snackbar.ids);
            }}
            hitSlop={10}
            disabled={snackbar.undoing}
            style={styles.snackbarLinkBtn}
            accessibilityRole="button"
            accessibilityLabel="Undo mark all read"
          >
            {snackbar.undoing ? (
              <ActivityIndicator size="small" color="#F49B4D" />
            ) : (
              <Text style={styles.snackbarLink}>Undo</Text>
            )}
          </Pressable>
        </View>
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
  navActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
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
  settingsBtn: {
    width: 28,
    height: 28,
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
  },
  expandedActions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 12,
    marginTop: 8,
  },
  manageLinkBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: c.accentMuted,
  },
  manageLinkText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: c.accent,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: c.accent,
    marginTop: 6,
    flexShrink: 0,
  },
  swipeAction: {
    backgroundColor: c.error,
    width: 96,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "column",
    gap: 4,
    paddingHorizontal: 12,
  },
  swipeActionText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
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
  snackbar: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: isDark ? "#1F2422" : "#2A2F2D",
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  snackbarText: {
    flex: 1,
    color: "#FFFFFF",
    fontSize: 13,
    fontFamily: "Inter_500Medium",
  },
  snackbarLinkBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  snackbarLink: {
    color: "#F49B4D",
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
  },
  snackbarSecondaryLink: {
    color: "#FFFFFF",
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    opacity: 0.85,
  },
});
