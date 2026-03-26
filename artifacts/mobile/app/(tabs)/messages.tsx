import React, { useCallback, useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  Pressable,
  RefreshControl,
  Platform,
  ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { useGetConversations } from "@workspace/api-client-react";

import Colors from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";

export default function MessagesScreen() {
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const { data: conversations = [], isLoading: loading, refetch } = useGetConversations({
    query: { enabled: !!token },
  });

  useFocusEffect(
    useCallback(() => {
      if (token) refetch();
    }, [token, refetch])
  );

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  const timeAgo = (dateStr: string | null | undefined) => {
    if (!dateStr) return "";
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h`;
    const days = Math.floor(hrs / 24);
    return `${days}d`;
  };

  if (!token) {
    return (
      <View style={[styles.container, styles.center]}>
        <Feather name="message-circle" size={48} color={Colors.dark.textMuted} />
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
        <Pressable onPress={() => router.back()}>
          <Feather name="arrow-left" size={24} color={Colors.dark.white} />
        </Pressable>
        <Text style={styles.title}>Messages</Text>
        <View style={{ width: 24 }} />
      </LinearGradient>

      <FlatList
        data={conversations}
        keyExtractor={(item) => item.id.toString()}
        renderItem={({ item }) => (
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
              <Text style={styles.listingTitle} numberOfLines={1}>
                {item.listingTitle}
              </Text>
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
        )}
        contentContainerStyle={{ paddingBottom: insets.bottom + 70 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.dark.primary} />
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Feather name="message-circle" size={48} color={Colors.dark.textMuted} />
            <Text style={styles.emptyText}>No messages yet</Text>
            <Text style={styles.emptySubtext}>Start a conversation with a seller</Text>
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
  listingTitle: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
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
  emptyContainer: {
    alignItems: "center",
    paddingVertical: 60,
    gap: 12,
  },
  emptyText: {
    fontSize: 18,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.textSecondary,
  },
  emptySubtext: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
});
