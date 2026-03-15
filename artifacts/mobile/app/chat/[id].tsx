import React, { useState, useCallback, useMemo } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  TextInput,
  Pressable,
  Platform,
  ActivityIndicator,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useGetMessages, useSendMessage, getGetMessagesQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";

import Colors from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";

interface ChatMessage {
  id: number;
  conversationId: number;
  senderId: number;
  text: string;
  createdAt: string;
}

export default function ChatScreen() {
  const { id, receiverId, listingId, otherUserName, listingTitle } =
    useLocalSearchParams<{
      id: string;
      receiverId?: string;
      listingId?: string;
      otherUserName?: string;
      listingTitle?: string;
    }>();
  const insets = useSafeAreaInsets();
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [newMessage, setNewMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [convId, setConvId] = useState<number | null>(id === "new" ? null : parseInt(id));
  const [pendingMessages, setPendingMessages] = useState<ChatMessage[]>([]);

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const { data: fetchedMessages = [], isLoading: loading } = useGetMessages(convId ?? 0, {
    query: {
      enabled: !!convId && !!token,
      refetchInterval: 5000,
    } as any,
  });

  const messages: ChatMessage[] = useMemo(() => {
    const serverMsgs = (fetchedMessages as ChatMessage[]).slice().reverse();
    const serverIds = new Set(serverMsgs.map((m) => m.id));
    const unsyncedPending = pendingMessages.filter((m) => !serverIds.has(m.id));
    return [...unsyncedPending, ...serverMsgs];
  }, [fetchedMessages, pendingMessages]);

  const sendMessageMutation = useSendMessage();

  const sendMessage = useCallback(async () => {
    if (!newMessage.trim() || !token) return;
    const messageText = newMessage.trim();
    setNewMessage("");
    setSending(true);

    try {
      const body: {
        text: string;
        receiverId: number;
        listingId: number;
        conversationId?: number;
      } = {
        text: messageText,
        receiverId: parseInt(receiverId || "0"),
        listingId: parseInt(listingId || "0"),
      };
      if (convId) body.conversationId = convId;

      const data = await sendMessageMutation.mutateAsync({ data: body });
      const msg = data as ChatMessage;
      if (!convId && msg.conversationId) {
        setConvId(msg.conversationId);
      }
      setPendingMessages((prev) => [msg, ...prev]);

      if (msg.conversationId) {
        queryClient.invalidateQueries({ queryKey: getGetMessagesQueryKey(msg.conversationId) });
      }
    } catch (e) {
      console.error("Failed to send message:", e);
      setNewMessage(messageText);
    } finally {
      setSending(false);
    }
  }, [newMessage, token, convId, receiverId, listingId, sendMessageMutation, queryClient]);

  const formatTime = (dateStr: string) => {
    const date = new Date(dateStr);
    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  };

  const renderMessage = ({ item }: { item: ChatMessage }) => {
    const isMe = item.senderId === user?.id;
    return (
      <View style={[styles.messageBubbleWrap, isMe && styles.myMessageWrap]}>
        <View style={[styles.messageBubble, isMe ? styles.myMessage : styles.theirMessage]}>
          <Text style={[styles.messageText, isMe && styles.myMessageText]}>{item.text}</Text>
          <Text style={[styles.messageTime, isMe && styles.myMessageTime]}>
            {formatTime(item.createdAt)}
          </Text>
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <View style={[styles.header, { paddingTop: insets.top + webTopInset + 8 }]}>
        <Pressable onPress={() => router.back()} style={styles.backButton}>
          <Feather name="arrow-left" size={22} color={Colors.dark.text} />
        </Pressable>
        <View style={styles.headerInfo}>
          <Text style={styles.headerName} numberOfLines={1}>
            {otherUserName || "Chat"}
          </Text>
          {listingTitle && (
            <Text style={styles.headerListing} numberOfLines={1}>
              {listingTitle}
            </Text>
          )}
        </View>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={Colors.dark.primary} />
        </View>
      ) : (
        <FlatList
          data={messages}
          keyExtractor={(item) => item.id.toString()}
          renderItem={renderMessage}
          inverted
          contentContainerStyle={styles.messageList}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.emptyChat}>
              <Feather name="message-circle" size={36} color={Colors.dark.textMuted} />
              <Text style={styles.emptyChatText}>Start the conversation</Text>
            </View>
          }
        />
      )}

      <View style={[styles.inputBar, { paddingBottom: insets.bottom + webBottomInset + 8 }]}>
        <View style={styles.inputContainer}>
          <TextInput
            style={styles.input}
            value={newMessage}
            onChangeText={setNewMessage}
            placeholder="Type a message..."
            placeholderTextColor={Colors.dark.textMuted}
            multiline
          />
        </View>
        <Pressable
          style={[styles.sendButton, (!newMessage.trim() || sending) && styles.sendDisabled]}
          onPress={sendMessage}
          disabled={!newMessage.trim() || sending}
        >
          <Feather name="send" size={18} color={Colors.dark.background} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.dark.border,
    gap: 12,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  headerInfo: {
    flex: 1,
    gap: 2,
  },
  headerName: {
    fontSize: 17,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.text,
  },
  headerListing: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.primary,
  },
  messageList: {
    padding: 16,
    gap: 8,
  },
  messageBubbleWrap: {
    flexDirection: "row",
    marginBottom: 4,
  },
  myMessageWrap: {
    justifyContent: "flex-end",
  },
  messageBubble: {
    maxWidth: "75%",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
  },
  myMessage: {
    backgroundColor: Colors.dark.primary,
    borderBottomRightRadius: 4,
  },
  theirMessage: {
    backgroundColor: Colors.dark.surface,
    borderBottomLeftRadius: 4,
  },
  messageText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.text,
    lineHeight: 22,
  },
  myMessageText: {
    color: Colors.dark.background,
  },
  messageTime: {
    fontSize: 10,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
    marginTop: 4,
    alignSelf: "flex-end",
  },
  myMessageTime: {
    color: "rgba(10,26,20,0.6)",
  },
  emptyChat: {
    alignItems: "center",
    gap: 8,
    paddingVertical: 40,
    transform: [{ scaleY: -1 }],
  },
  emptyChatText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
  inputBar: {
    flexDirection: "row",
    padding: 12,
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.dark.border,
    backgroundColor: Colors.dark.tabBar,
    alignItems: "flex-end",
  },
  inputContainer: {
    flex: 1,
    backgroundColor: Colors.dark.surface,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    maxHeight: 120,
  },
  input: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.text,
  },
  sendButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: Colors.dark.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  sendDisabled: {
    opacity: 0.5,
  },
});
