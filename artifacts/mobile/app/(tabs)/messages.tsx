import React, { useCallback, useState, useRef, useEffect } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  Pressable,
  RefreshControl,
  Platform,
  ActivityIndicator,
  Animated,
  Alert,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { Swipeable } from "react-native-gesture-handler";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { API_BASE } from "@/constants/api";

interface ConversationItem {
  id: number;
  listingId: number;
  listingTitle: string;
  listingImage: string | null;
  isBuyer?: boolean;
  otherUser: {
    id: number;
    name: string;
    profilePhoto: string | null;
    isVerified: boolean;
    rating: number | null;
  };
  lastMessage: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  isArchived?: boolean;
}

function SwipeableConversation({
  item,
  isArchived,
  onArchive,
  onUnarchive,
}: {
  item: ConversationItem;
  isArchived: boolean;
  onArchive: (id: number) => void;
  onUnarchive: (id: number) => void;
}) {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = createStyles(colors);
  const swipeableRef = useRef<Swipeable>(null);
  const isSwipingRef = useRef(false);

  const renderRightActions = (
    progress: Animated.AnimatedInterpolation<number>,
    dragX: Animated.AnimatedInterpolation<number>
  ) => {
    const scale = dragX.interpolate({
      inputRange: [-100, -50, 0],
      outputRange: [1, 0.8, 0],
      extrapolate: "clamp",
    });
    const opacity = dragX.interpolate({
      inputRange: [-100, -50, 0],
      outputRange: [1, 0.8, 0],
      extrapolate: "clamp",
    });

    return (
      <Pressable
        style={[styles.archiveAction, isArchived ? styles.unarchiveAction : null]}
        onPress={() => {
          swipeableRef.current?.close();
          if (isArchived) {
            onUnarchive(item.id);
          } else {
            onArchive(item.id);
          }
        }}
      >
        <Animated.View style={{ alignItems: "center", gap: 4, transform: [{ scale }], opacity }}>
          <Feather name={isArchived ? "inbox" : "archive"} size={22} color={colors.white} />
          <Text style={styles.archiveActionText}>{isArchived ? "Unarchive" : "Archive"}</Text>
        </Animated.View>
      </Pressable>
    );
  };

  return (
    <Swipeable
      ref={swipeableRef}
      renderRightActions={renderRightActions}
      overshootRight={false}
      friction={2}
      rightThreshold={40}
      onSwipeableWillOpen={() => { isSwipingRef.current = true; }}
      onSwipeableClose={() => { isSwipingRef.current = false; }}
    >
      <Pressable
        style={({ pressed }) => [styles.conversationItem, pressed && { opacity: 0.7 }]}
        onPress={() => {
          if (isSwipingRef.current) return;
          router.push({
            pathname: "/chat/[id]",
            params: {
              id: item.id.toString(),
              receiverId: item.otherUser?.id?.toString() ?? "",
              listingId: item.listingId?.toString() ?? "",
              otherUserName: item.otherUser?.name ?? "",
              listingTitle: item.listingTitle ?? "",
            },
          });
        }}
      >
        <View style={styles.avatarContainer}>
          {item.otherUser?.profilePhoto && (item.otherUser.profilePhoto.startsWith("data:") || item.otherUser.profilePhoto.startsWith("http")) ? (
            <Image source={{ uri: item.otherUser.profilePhoto }} style={styles.avatar} />
          ) : (
            <LinearGradient
              colors={isDark ? ["#4A8C8A", "#B8896A"] : colors.gradient as unknown as string[]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.avatarPlaceholder}
            >
              <Feather name="user" size={20} color={colors.white} />
            </LinearGradient>
          )}
          {(item.unreadCount ?? 0) > 0 && (
            <View style={styles.unreadBadge}>
              <Text style={styles.unreadText}>{item.unreadCount}</Text>
            </View>
          )}
        </View>
        <View style={styles.conversationInfo}>
          <View style={styles.conversationTop}>
            <Text style={styles.userName} numberOfLines={1}>
              {item.otherUser?.name ?? "User"}
              {item.otherUser?.isVerified && " "}
            </Text>
            <Text style={styles.timeText}>{timeAgo(item.lastMessageAt)}</Text>
          </View>
          <View style={styles.listingRow}>
            <Text style={styles.listingTitle} numberOfLines={1}>
              {item.listingTitle}
            </Text>
            <View style={[styles.roleBadge, item.isBuyer ? styles.buyingBadge : styles.sellingBadge]}>
              <Text style={[styles.roleBadgeText, item.isBuyer ? styles.buyingText : styles.sellingText]}>
                {item.isBuyer ? "Their listing" : "Your listing"}
              </Text>
            </View>
          </View>
          {item.lastMessage && (
            <Text
              style={[styles.lastMessage, (item.unreadCount ?? 0) > 0 && styles.unreadMessage]}
              numberOfLines={1}
            >
              {item.lastMessage}
            </Text>
          )}
        </View>
      </Pressable>
    </Swipeable>
  );
}

function timeAgo(dateStr: string | null | undefined) {
  if (!dateStr) return "";
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

export default function MessagesScreen() {
  const colors = useColors();
  const styles = createStyles(colors);
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const [showArchived, setShowArchived] = useState(false);
  const [mainConversations, setMainConversations] = useState<ConversationItem[]>([]);
  const [archivedConversations, setArchivedConversations] = useState<ConversationItem[]>([]);
  const [mainLoaded, setMainLoaded] = useState(false);
  const [archivedLoaded, setArchivedLoaded] = useState(false);

  const conversations = showArchived ? archivedConversations : mainConversations;
  const loading = showArchived ? !archivedLoaded : !mainLoaded;

  const fetchConversations = useCallback(async (archived?: boolean) => {
    if (!token) return;
    const isArchived = archived ?? showArchived;
    try {
      const url = isArchived
        ? `${API_BASE}/messages/conversations?archived=true`
        : `${API_BASE}/messages/conversations`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        if (isArchived) {
          setArchivedConversations(data);
          setArchivedLoaded(true);
        } else {
          setMainConversations(data);
          setMainLoaded(true);
        }
      }
    } catch (e) {
      console.error("Fetch conversations error:", e);
    }
  }, [token, showArchived]);

  useEffect(() => {
    fetchConversations();
  }, [showArchived, token]);

  useFocusEffect(
    useCallback(() => {
      if (token) fetchConversations(false);
    }, [token])
  );

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchConversations();
    } finally {
      setTimeout(() => setRefreshing(false), 300);
    }
  }, [fetchConversations]);

  const archiveChat = useCallback(async (convId: number) => {
    try {
      const res = await fetch(`${API_BASE}/messages/conversations/${convId}/archive`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setMainConversations(prev => prev.filter(c => c.id !== convId));
        setArchivedLoaded(false);
      }
    } catch (e) {
      console.error("Archive error:", e);
    }
  }, [token]);

  const unarchiveChat = useCallback(async (convId: number) => {
    try {
      const res = await fetch(`${API_BASE}/messages/conversations/${convId}/archive`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setArchivedConversations(prev => prev.filter(c => c.id !== convId));
        setMainLoaded(false);
      }
    } catch (e) {
      console.error("Unarchive error:", e);
    }
  }, [token]);

  const handleArchive = useCallback((convId: number) => {
    Alert.alert(
      "Archive Chat",
      "This chat will be moved to your archived chats. You can recover it anytime.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Archive", style: "destructive", onPress: () => archiveChat(convId) },
      ]
    );
  }, [archiveChat]);

  if (!token) {
    return (
      <View style={[styles.container, styles.center]}>
        <View style={styles.emptyIconWrap}>
          <Feather name="message-circle" size={36} color={colors.accent} />
        </View>
        <Text style={styles.emptyTitle}>Your messages</Text>
        <Text style={styles.emptyText}>Sign in to view messages</Text>
      </View>
    );
  }

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient as unknown as string[]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.header, { paddingTop: insets.top + webTopInset + 12 }]}
      >
        <Pressable onPress={() => {
          if (showArchived) {
            setShowArchived(false);
          } else {
            router.back();
          }
        }}>
          <Feather name="arrow-left" size={24} color={colors.white} />
        </Pressable>
        <Text style={styles.title}>{showArchived ? "Archived Chats" : "Messages"}</Text>
        {!showArchived ? (
          <Pressable
            onPress={() => setShowArchived(true)}
            style={{ padding: 4 }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Feather name="archive" size={22} color={colors.white} />
          </Pressable>
        ) : (
          <View style={{ width: 24 }} />
        )}
      </LinearGradient>

      <FlatList
        data={conversations as ConversationItem[]}
        keyExtractor={(item) => item.id.toString()}
        renderItem={({ item }) => (
          <SwipeableConversation
            item={item}
            isArchived={showArchived}
            onArchive={handleArchive}
            onUnarchive={unarchiveChat}
          />
        )}
        contentContainerStyle={{ paddingBottom: insets.bottom + 70 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} />
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Feather name={showArchived ? "archive" : "message-circle"} size={48} color={colors.textMuted} />
            <Text style={styles.emptyText}>
              {showArchived ? "No archived chats" : "No messages yet"}
            </Text>
            <Text style={styles.emptySubtext}>
              {showArchived
                ? "Swipe left on a chat to archive it"
                : "Start a conversation with a seller"}
            </Text>
          </View>
        }
      />
    </View>
  );
}

const createStyles = (c: ColorPalette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  title: {
    fontSize: 20,
    fontFamily: "Inter_700Bold",
    color: c.white,
  },
  conversationItem: {
    flexDirection: "row",
    padding: 16,
    gap: 12,
    alignItems: "center",
    backgroundColor: c.background,
  },
  avatarContainer: {
    position: "relative",
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
  },
  avatarPlaceholder: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: c.border,
  },
  unreadBadge: {
    position: "absolute",
    top: -2,
    right: -2,
    backgroundColor: c.primary,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  unreadText: {
    fontSize: 11,
    fontFamily: "Inter_700Bold",
    color: c.background,
  },
  conversationInfo: {
    flex: 1,
    gap: 2,
  },
  conversationTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  userName: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: c.text,
    flex: 1,
  },
  timeText: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  listingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  listingTitle: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.primary,
    flexShrink: 1,
  },
  roleBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    flexShrink: 0,
  },
  buyingBadge: {
    backgroundColor: "rgba(74,159,160,0.12)",
  },
  sellingBadge: {
    backgroundColor: "rgba(232,167,111,0.12)",
  },
  roleBadgeText: {
    fontSize: 10,
    fontFamily: "Inter_600SemiBold",
  },
  buyingText: {
    color: c.accent,
  },
  sellingText: {
    color: c.primary,
  },
  lastMessage: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    marginTop: 2,
  },
  unreadMessage: {
    color: c.text,
    fontFamily: "Inter_500Medium",
  },
  separator: {
    height: 1,
    backgroundColor: c.border,
    marginHorizontal: 16,
  },
  archiveAction: {
    backgroundColor: c.accent,
    justifyContent: "center",
    alignItems: "center",
    width: 90,
  },
  unarchiveAction: {
    backgroundColor: c.primary,
  },
  archiveActionText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  emptyContainer: {
    alignItems: "center",
    paddingVertical: 60,
    gap: 12,
  },
  emptyIconWrap: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: c.accentMuted,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
    color: c.text,
  },
  emptyText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  emptySubtext: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
});
