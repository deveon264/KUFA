import React, { useCallback, useState, useRef } from "react";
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
import { Feather, Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { Swipeable } from "react-native-gesture-handler";

import { useQueryClient } from "@tanstack/react-query";
import {
  useGetConversations,
  getGetConversationsQueryKey,
  getGetUnreadCountQueryKey,
  usePinConversation,
  useUnpinConversation,
  useSoftDeleteConversation,
  useRestoreConversation,
} from "@workspace/api-client-react";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { useConversationTyping } from "@/context/RealtimeContext";
import { resolveImageUri } from "@/lib/imageUrl";
import { TypingDots } from "@/components/TypingDots";

const sortConversations = (list: ConversationItem[]) =>
  [...list].sort((a, b) => {
    if (a.isPinned && !b.isPinned) return -1;
    if (!a.isPinned && b.isPinned) return 1;
    if (!a.lastMessageAt) return 1;
    if (!b.lastMessageAt) return -1;
    return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
  });

interface ConversationItem {
  id: number;
  listingId: number | null;
  listingTitle: string | null;
  listingImage: string | null;
  shopProductId?: number | null;
  shopProductTitle?: string | null;
  shopProductImage?: string | null;
  shopProductPrice?: number | null;
  shopProductShopName?: string | null;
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
  isPinned?: boolean;
  isDeleted?: boolean;
  deletedAt?: string | null;
}

function SwipeableConversation({
  item,
  isDeletedView,
  onDelete,
  onRestore,
  onPin,
  onUnpin,
  onOpen,
}: {
  item: ConversationItem;
  isDeletedView: boolean;
  onDelete: (id: number) => void;
  onRestore: (id: number) => void;
  onPin: (id: number) => void;
  onUnpin: (id: number) => void;
  onOpen: (item: ConversationItem) => void;
}) {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = createStyles(colors, isDark);
  const swipeableRef = useRef<Swipeable>(null);
  const isSwipingRef = useRef(false);

  const typingUserIds = useConversationTyping(item.id);
  const otherUserId = item.otherUser?.id;
  const otherUserPhoto = resolveImageUri(item.otherUser?.profilePhoto);
  const isOtherTyping = otherUserId
    ? typingUserIds.includes(otherUserId)
    : typingUserIds.length > 0;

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

    if (isDeletedView) {
      return (
        <Pressable
          style={[styles.swipeAction, { backgroundColor: colors.accent }]}
          onPress={() => {
            swipeableRef.current?.close();
            onRestore(item.id);
          }}
        >
          <Animated.View style={{ alignItems: "center", gap: 4, transform: [{ scale }], opacity }}>
            <Feather name="rotate-ccw" size={22} color={colors.white} />
            <Text style={styles.swipeActionText}>Restore</Text>
          </Animated.View>
        </Pressable>
      );
    }

    return (
      <Pressable
        style={[styles.swipeAction, { backgroundColor: "#E53935" }]}
        onPress={() => {
          swipeableRef.current?.close();
          onDelete(item.id);
        }}
      >
        <Animated.View style={{ alignItems: "center", gap: 4, transform: [{ scale }], opacity }}>
          <Feather name="trash-2" size={22} color={colors.white} />
          <Text style={styles.swipeActionText}>Delete</Text>
        </Animated.View>
      </Pressable>
    );
  };

  const renderLeftActions = (
    progress: Animated.AnimatedInterpolation<number>,
    dragX: Animated.AnimatedInterpolation<number>
  ) => {
    if (isDeletedView) return null;

    const scale = dragX.interpolate({
      inputRange: [0, 50, 100],
      outputRange: [0, 0.8, 1],
      extrapolate: "clamp",
    });
    const opacity = dragX.interpolate({
      inputRange: [0, 50, 100],
      outputRange: [0, 0.8, 1],
      extrapolate: "clamp",
    });

    return (
      <Pressable
        style={[styles.swipeAction, { backgroundColor: item.isPinned ? colors.textMuted : colors.accent }]}
        onPress={() => {
          swipeableRef.current?.close();
          if (item.isPinned) {
            onUnpin(item.id);
          } else {
            onPin(item.id);
          }
        }}
      >
        <Animated.View style={{ alignItems: "center", gap: 4, transform: [{ scale }], opacity }}>
          <Feather name="map-pin" size={22} color={colors.white} />
          <Text style={styles.swipeActionText}>{item.isPinned ? "Unpin" : "Pin"}</Text>
        </Animated.View>
      </Pressable>
    );
  };

  return (
    <Swipeable
      ref={swipeableRef}
      renderRightActions={renderRightActions}
      renderLeftActions={renderLeftActions}
      overshootRight={false}
      overshootLeft={false}
      friction={2}
      rightThreshold={40}
      leftThreshold={40}
      onSwipeableWillOpen={() => { isSwipingRef.current = true; }}
      onSwipeableClose={() => { isSwipingRef.current = false; }}
    >
      <Pressable
        style={({ pressed }) => [styles.conversationItem, pressed && { opacity: 0.7 }]}
        onPress={() => {
          if (isSwipingRef.current) return;
          onOpen(item);
          // Pass through the appropriate subject (listing OR shop product)
          // so the chat header / preview row can deep-link to the right
          // subject screen on tap. shopProductId takes precedence when set.
          const subjectTitle = item.shopProductId
            ? item.shopProductTitle ?? ""
            : item.listingTitle ?? "";
          router.push({
            pathname: "/chat/[id]",
            params: {
              id: item.id.toString(),
              receiverId: item.otherUser?.id?.toString() ?? "",
              listingId: item.shopProductId ? "" : item.listingId?.toString() ?? "",
              shopProductId: item.shopProductId ? item.shopProductId.toString() : "",
              otherUserName: item.shopProductId
                ? (item.shopProductShopName ?? item.otherUser?.name ?? "")
                : (item.otherUser?.name ?? ""),
              otherUserVerified: item.otherUser?.isVerified ? "1" : "0",
              listingTitle: subjectTitle,
            },
          });
        }}
      >
        {item.isPinned && !isDeletedView && (
          <View style={styles.pinIndicator}>
            <Feather name="map-pin" size={10} color={colors.accent} />
          </View>
        )}
        <View style={styles.avatarContainer}>
          {otherUserPhoto ? (
            <Image source={{ uri: otherUserPhoto }} style={styles.avatar} />
          ) : (
            <LinearGradient
              colors={isDark ? (["#4A8C8A", "#B8896A"] as const) : colors.gradient}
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
            <View style={styles.nameRow}>
              <Text style={styles.userName} numberOfLines={1}>
                {item.otherUser?.name ?? "User"}
              </Text>
              {item.otherUser?.isVerified && (
                <Ionicons
                  name="checkmark-circle"
                  size={14}
                  color={colors.accent}
                  style={{ marginLeft: 4 }}
                />
              )}
            </View>
            <Text style={styles.timeText}>{timeAgo(item.lastMessageAt)}</Text>
          </View>
          <View style={styles.listingRow}>
            <Text style={styles.listingTitle} numberOfLines={1}>
              {item.shopProductId ? item.shopProductTitle : item.listingTitle}
            </Text>
            <View style={[styles.roleBadge, item.isBuyer ? styles.buyingBadge : styles.sellingBadge]}>
              <Text style={[styles.roleBadgeText, item.isBuyer ? styles.buyingText : styles.sellingText]}>
                {item.shopProductId
                  ? (item.isBuyer ? "Their product" : "Your product")
                  : (item.isBuyer ? "Their listing" : "Your listing")}
              </Text>
            </View>
          </View>
          {isOtherTyping ? (
            <View style={styles.typingRow}>
              <TypingDots color={colors.accent} />
            </View>
          ) : (
            item.lastMessage && (
              <Text
                style={[styles.lastMessage, (item.unreadCount ?? 0) > 0 && styles.unreadMessage]}
                numberOfLines={1}
              >
                {item.lastMessage}
              </Text>
            )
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
  const { isDark } = useTheme();
  const styles = createStyles(colors, isDark);
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const [showDeleted, setShowDeleted] = useState(false);

  const mainConversationsQueryKey = getGetConversationsQueryKey();
  const deletedConversationsQueryKey = getGetConversationsQueryKey({ deleted: true });

  const {
    data: mainData,
    isLoading: mainLoading,
    refetch: refetchMain,
  } = useGetConversations<ConversationItem[]>(undefined, {
    query: { enabled: !!token },
  });

  const {
    data: deletedData,
    isLoading: deletedLoading,
    refetch: refetchDeleted,
  } = useGetConversations<ConversationItem[]>(
    { deleted: true },
    {
      query: { enabled: !!token && showDeleted },
    },
  );

  const mainConversations = mainData ?? [];
  const deletedConversations = deletedData ?? [];
  const conversations = showDeleted ? deletedConversations : mainConversations;
  const loading = showDeleted
    ? deletedLoading && deletedConversations.length === 0
    : mainLoading && mainConversations.length === 0;

  const handleOpenConversation = useCallback((item: ConversationItem) => {
    const prevUnread = item.unreadCount ?? 0;
    if (prevUnread <= 0) return;
    queryClient.setQueryData<ConversationItem[] | undefined>(
      mainConversationsQueryKey,
      (old) => {
        if (!old) return old;
        return old.map((c) => (c.id === item.id ? { ...c, unreadCount: 0 } : c));
      }
    );
    queryClient.setQueryData<{ unreadCount: number } | undefined>(
      getGetUnreadCountQueryKey(),
      (old) => {
        const current = old?.unreadCount ?? 0;
        return { unreadCount: Math.max(0, current - prevUnread) };
      }
    );
    // The OS-level app icon badge is kept in sync from the unread-count
    // query and realtime `message:new` payloads (see `RealtimeContext`).
    // We deliberately don't optimistically clear the badge to 0 here —
    // doing so would briefly show "0" on the icon when other
    // conversations still have unread messages, before the unread-count
    // refetch lands and re-applies the correct number.
  }, [queryClient, mainConversationsQueryKey]);

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (showDeleted) {
        await refetchDeleted();
      } else {
        await refetchMain();
      }
    } finally {
      setTimeout(() => setRefreshing(false), 300);
    }
  }, [showDeleted, refetchMain, refetchDeleted]);

  const softDeleteMutation = useSoftDeleteConversation({
    mutation: {
      onSuccess: (_data, { id }) => {
        queryClient.setQueryData<ConversationItem[] | undefined>(
          mainConversationsQueryKey,
          (old) => (old ? old.filter((c) => c.id !== id) : old)
        );
        queryClient.invalidateQueries({ queryKey: deletedConversationsQueryKey });
      },
      onError: (e) => {
        console.error("Delete error:", e);
      },
    },
  });

  const restoreMutation = useRestoreConversation({
    mutation: {
      onSuccess: (_data, { id }) => {
        queryClient.setQueryData<ConversationItem[] | undefined>(
          deletedConversationsQueryKey,
          (old) => (old ? old.filter((c) => c.id !== id) : old)
        );
        queryClient.invalidateQueries({ queryKey: mainConversationsQueryKey });
      },
      onError: (e) => {
        console.error("Restore error:", e);
      },
    },
  });

  const pinMutation = usePinConversation({
    mutation: {
      onSuccess: (_data, { id }) => {
        queryClient.setQueryData<ConversationItem[] | undefined>(
          mainConversationsQueryKey,
          (old) => {
            if (!old) return old;
            return sortConversations(
              old.map((c) => (c.id === id ? { ...c, isPinned: true } : c))
            );
          }
        );
      },
      onError: (e) => {
        console.error("Pin error:", e);
      },
    },
  });

  const unpinMutation = useUnpinConversation({
    mutation: {
      onSuccess: (_data, { id }) => {
        queryClient.setQueryData<ConversationItem[] | undefined>(
          mainConversationsQueryKey,
          (old) => {
            if (!old) return old;
            return sortConversations(
              old.map((c) => (c.id === id ? { ...c, isPinned: false } : c))
            );
          }
        );
      },
      onError: (e) => {
        console.error("Unpin error:", e);
      },
    },
  });

  const softDeleteChat = useCallback((convId: number) => {
    softDeleteMutation.mutate({ id: convId });
  }, [softDeleteMutation]);

  const restoreChat = useCallback((convId: number) => {
    restoreMutation.mutate({ id: convId });
  }, [restoreMutation]);

  const pinChat = useCallback((convId: number) => {
    pinMutation.mutate({ id: convId });
  }, [pinMutation]);

  const unpinChat = useCallback((convId: number) => {
    unpinMutation.mutate({ id: convId });
  }, [unpinMutation]);

  const handleDelete = useCallback((convId: number) => {
    Alert.alert(
      "Delete Chat",
      "This chat will be moved to Deleted Chats for 90 days before being permanently removed.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => softDeleteChat(convId) },
      ]
    );
  }, [softDeleteChat]);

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
        <ActivityIndicator size="large" color="#F49B4D" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.header, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => {
          if (showDeleted) {
            setShowDeleted(false);
          } else {
            router.back();
          }
        }}>
          <Feather name="arrow-left" size={24} color={colors.white} />
        </Pressable>
        <Text style={styles.title}>{showDeleted ? "Deleted Chats" : "Messages"}</Text>
        {!showDeleted ? (
          <Pressable
            onPress={() => setShowDeleted(true)}
            style={styles.trashBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Deleted chats"
            accessibilityRole="button"
          >
            <Feather name="trash-2" size={22} color={colors.white} />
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
            isDeletedView={showDeleted}
            onDelete={handleDelete}
            onRestore={restoreChat}
            onPin={pinChat}
            onUnpin={unpinChat}
            onOpen={handleOpenConversation}
          />
        )}
        contentContainerStyle={[
          { paddingBottom: insets.bottom + 70 },
          conversations.length === 0 && { flexGrow: 1 },
        ]}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F49B4D" colors={["#F49B4D"]} />
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListHeaderComponent={showDeleted ? (
          <View style={styles.deletedBanner}>
            <Feather name="info" size={16} color={isDark ? "#F4AB74" : colors.accent} />
            <Text style={styles.deletedBannerText}>
              Deleted chats will be permanently removed after 90 days. Swipe right to restore a chat.
            </Text>
          </View>
        ) : null}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Feather name={showDeleted ? "trash-2" : "message-circle"} size={48} color={colors.textMuted} />
            <Text style={styles.emptyText}>
              {showDeleted ? "No deleted chats" : "No messages yet"}
            </Text>
            <Text style={styles.emptySubtext}>
              {showDeleted
                ? "Deleted chats will appear here for 90 days"
                : "Start a conversation with a seller"}
            </Text>
          </View>
        }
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
  trashBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    ...(isDark ? {
      backgroundColor: "rgba(58,67,64,0.6)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.15)",
    } : {
      backgroundColor: "rgba(255,255,255,0.15)",
    }),
  },
  conversationItem: {
    flexDirection: "row",
    padding: 16,
    gap: 12,
    alignItems: "center",
    backgroundColor: c.background,
  },
  pinIndicator: {
    position: "absolute",
    top: 8,
    left: 8,
    zIndex: 1,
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
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    minWidth: 0,
  },
  userName: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: c.text,
    flexShrink: 1,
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
  typingRow: {
    flexDirection: "row",
    alignItems: "center",
    height: 20,
    marginTop: 4,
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
  swipeAction: {
    justifyContent: "center",
    alignItems: "center",
    width: 90,
  },
  swipeActionText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  deletedBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 4,
    padding: 14,
    borderRadius: 12,
    backgroundColor: isDark ? "rgba(74,159,160,0.12)" : "rgba(74,159,160,0.08)",
    borderWidth: 1,
    borderColor: isDark ? "rgba(74,159,160,0.2)" : "rgba(74,159,160,0.15)",
  },
  deletedBannerText: {
    flex: 1,
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: c.textSecondary,
    lineHeight: 18,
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
