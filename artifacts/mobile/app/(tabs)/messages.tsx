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

import Colors from "@/constants/colors";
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
  const swipeableRef = useRef<Swipeable>(null);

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
          <Feather name={isArchived ? "inbox" : "archive"} size={22} color={Colors.dark.white} />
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
    >
      <Pressable
        style={({ pressed }) => [styles.conversationItem, pressed && { opacity: 0.7 }]}
        onPress={() =>
          router.push({
            pathname: "/chat/[id]",
            params: {
              id: item.id.toString(),
              receiverId: item.otherUser?.id?.toString() ?? "",
              listingId: item.listingId?.toString() ?? "",
              otherUserName: item.otherUser?.name ?? "",
              listingTitle: item.listingTitle ?? "",
            },
          })
        }
      >
        <View style={styles.avatarContainer}>
          {item.otherUser?.profilePhoto ? (
            <Image source={{ uri: item.otherUser.profilePhoto }} style={styles.avatar} />
          ) : (
            <View style={styles.avatarPlaceholder}>
              <Feather name="user" size={20} color={Colors.dark.textMuted} />
            </View>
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
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const [showArchived, setShowArchived] = useState(false);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchConversations = useCallback(async () => {
    if (!token) return;
    try {
      const url = showArchived
        ? `${API_BASE}/messages/conversations?archived=true`
        : `${API_BASE}/messages/conversations`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setConversations(data);
      }
    } catch (e) {
      console.error("Fetch conversations error:", e);
    } finally {
      setLoading(false);
    }
  }, [token, showArchived]);

  useEffect(() => {
    fetchConversations();
  }, [fetchConversations]);

  useFocusEffect(
    useCallback(() => {
      if (token) fetchConversations();
    }, [token, fetchConversations])
  );

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = async () => {
    setRefreshing(true);
    await fetchConversations();
    setRefreshing(false);
  };

  const archiveChat = useCallback(async (convId: number) => {
    try {
      const res = await fetch(`${API_BASE}/messages/conversations/${convId}/archive`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        fetchConversations();
      }
    } catch (e) {
      console.error("Archive error:", e);
    }
  }, [token, fetchConversations]);

  const unarchiveChat = useCallback(async (convId: number) => {
    try {
      const res = await fetch(`${API_BASE}/messages/conversations/${convId}/archive`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        fetchConversations();
      }
    } catch (e) {
      console.error("Unarchive error:", e);
    }
  }, [token, fetchConversations]);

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
          <Feather name="message-circle" size={36} color={Colors.dark.accent} />
        </View>
        <Text style={styles.emptyTitle}>Your messages</Text>
        <Text style={styles.emptyText}>Sign in to view messages</Text>
      </View>
    );
  }

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color={Colors.dark.primary} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={Colors.dark.gradient}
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
          <Feather name="arrow-left" size={24} color={Colors.dark.white} />
        </Pressable>
        <Text style={styles.title}>{showArchived ? "Archived Chats" : "Messages"}</Text>
        {!showArchived ? (
          <Pressable
            onPress={() => setShowArchived(true)}
            style={{ padding: 4 }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Feather name="archive" size={22} color={Colors.dark.white} />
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
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.dark.primary} />
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Feather name={showArchived ? "archive" : "message-circle"} size={48} color={Colors.dark.textMuted} />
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
    color: Colors.dark.white,
  },
  conversationItem: {
    flexDirection: "row",
    padding: 16,
    gap: 12,
    alignItems: "center",
    backgroundColor: Colors.dark.background,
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
    backgroundColor: Colors.dark.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: Colors.dark.border,
  },
  unreadBadge: {
    position: "absolute",
    top: -2,
    right: -2,
    backgroundColor: Colors.dark.primary,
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
    color: Colors.dark.background,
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
    color: Colors.dark.text,
    flex: 1,
  },
  timeText: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
  listingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  listingTitle: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.primary,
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
    color: Colors.dark.accent,
  },
  sellingText: {
    color: Colors.dark.primary,
  },
  lastMessage: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
    marginTop: 2,
  },
  unreadMessage: {
    color: Colors.dark.text,
    fontFamily: "Inter_500Medium",
  },
  separator: {
    height: 1,
    backgroundColor: Colors.dark.border,
    marginHorizontal: 16,
  },
  archiveAction: {
    backgroundColor: Colors.dark.accent,
    justifyContent: "center",
    alignItems: "center",
    width: 90,
  },
  unarchiveAction: {
    backgroundColor: Colors.dark.primary,
  },
  archiveActionText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.white,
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
    backgroundColor: "#EDF7F7",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.text,
  },
  emptyText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
  emptySubtext: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
});
