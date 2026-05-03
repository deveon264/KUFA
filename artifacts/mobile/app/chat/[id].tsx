import React, { useState, useCallback, useMemo, useEffect, useRef } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  TextInput,
  Pressable,
  Platform,
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  ScrollView,
  AppState,
  type AppStateStatus,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import { Feather } from "@expo/vector-icons";
import { router, useLocalSearchParams, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { LinearGradient } from "expo-linear-gradient";
import {
  useGetMessages,
  useSendMessage,
  useGetConversations,
  sendImageMessage,
  sendVideoMessage,
  sendFileMessage,
  useBlockUser,
  useReportUser,
  useDeleteConversation,
  useCheckReviewEligibility,
  useMarkConversationRead,
  getGetMessagesQueryKey,
  getGetConversationsQueryKey,
  getGetUnreadCountQueryKey,
  getCheckReviewEligibilityQueryKey,
  type CustomFetchOptions,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import * as Location from "expo-location";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";

import {
  buildUploadRetryAlertButtons,
  formatSendFileAlert,
  formatSendVideoErrorMessage,
  runUploadWithAutoRetry,
  validateChatFile,
  validateChatVideo,
} from "@/lib/chatFileLimits";
import { resolveImageUri } from "@/lib/imageUrl";
import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { useNotificationPermission } from "@/context/NotificationPermissionContext";
import ImageViewer from "@/components/ImageViewer";
import { RatingModal } from "@/components/RatingModal";
import {
  useConversationLastRead,
  useConversationTyping,
  useRealtime,
} from "@/context/RealtimeContext";
import { TypingDots } from "@/components/TypingDots";

// Overlay drawn on top of a media (image / video) bubble while its bytes are
// still streaming to the server. Mirrors the WhatsApp / iMessage pattern: a
// dim layer with the live percentage in the middle and a small cancel
// affordance in the corner so the user can abort before the upload finishes.
//
// When `status === "failed"` the same surface flips to a red error state so
// the optimistic bubble doesn't silently vanish on a network/server error
// (which would otherwise look identical to a user-initiated cancel). Tapping
// the overlay opens a Retry/Delete action sheet via `onErrorPress`.
function MediaUploadOverlay({
  progress,
  onCancel,
  status,
  errorMessage,
  onErrorPress,
}: {
  progress: number;
  onCancel: () => void;
  status: "uploading" | "failed";
  errorMessage?: string;
  onErrorPress: () => void;
}) {
  if (status === "failed") {
    const a11yLabel = errorMessage
      ? `Upload failed: ${errorMessage}. Tap for options.`
      : "Upload failed. Tap for options.";
    return (
      <Pressable
        onPress={onErrorPress}
        style={mediaOverlayStyles.container}
        accessibilityRole="button"
        accessibilityLabel={a11yLabel}
      >
        <View style={mediaOverlayStyles.dimError} pointerEvents="none" />
        <View style={mediaOverlayStyles.center} pointerEvents="none">
          <View style={mediaOverlayStyles.errorBadge}>
            <Feather name="alert-circle" size={22} color="#FFFFFF" />
          </View>
          <Text style={mediaOverlayStyles.errorTitle}>Failed to send</Text>
          <Text style={mediaOverlayStyles.errorHint}>Tap for options</Text>
        </View>
      </Pressable>
    );
  }
  const pct = Math.max(0, Math.min(1, progress));
  const display = Math.round(pct * 100);
  return (
    <View
      pointerEvents="box-none"
      style={mediaOverlayStyles.container}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: display }}
    >
      <View style={mediaOverlayStyles.dim} pointerEvents="none" />
      <View style={mediaOverlayStyles.center} pointerEvents="none">
        <Text style={mediaOverlayStyles.percentText}>{display}%</Text>
      </View>
      <Pressable
        onPress={onCancel}
        style={mediaOverlayStyles.cancelBtn}
        accessibilityLabel="Cancel upload"
        accessibilityRole="button"
        hitSlop={6}
      >
        <Feather name="x" size={16} color="#FFFFFF" />
      </Pressable>
      <View style={mediaOverlayStyles.trackWrap} pointerEvents="none">
        <View style={mediaOverlayStyles.track}>
          <View style={[mediaOverlayStyles.fill, { width: `${display}%` }]} />
        </View>
      </View>
    </View>
  );
}

const mediaOverlayStyles = StyleSheet.create({
  container: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 14,
    overflow: "hidden",
  },
  dim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  percentText: {
    fontSize: 18,
    fontFamily: "Inter_600SemiBold",
    color: "#FFFFFF",
  },
  cancelBtn: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  trackWrap: {
    position: "absolute",
    left: 8,
    right: 8,
    bottom: 8,
  },
  track: {
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.3)",
    overflow: "hidden",
  },
  fill: {
    height: "100%",
    backgroundColor: "#FFFFFF",
  },
  dimError: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  errorBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#FF3B30",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 6,
  },
  errorTitle: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
    color: "#FFFFFF",
  },
  errorHint: {
    marginTop: 2,
    fontSize: 11,
    fontFamily: "Inter_500Medium",
    color: "rgba(255,255,255,0.85)",
  },
});

// Inline progress shown inside a file bubble (which has no image preview to
// overlay). A thin bar + percentage + cancel link, kept compact so the bubble
// shape doesn't shift much when the upload finishes and the row collapses
// back to "Tap to open".
function FileUploadInline({
  progress,
  onCancel,
  isMe,
  colors,
  status,
  errorMessage,
  onErrorPress,
}: {
  progress: number;
  onCancel: () => void;
  isMe: boolean;
  colors: ColorPalette;
  status: "uploading" | "failed";
  errorMessage?: string;
  onErrorPress: () => void;
}) {
  if (status === "failed") {
    // File bubbles have no preview surface, so the failed state lives as a
    // compact inline row below the filename. Tapping it surfaces the same
    // Retry/Delete sheet the media overlay opens.
    const errorColor = isMe ? "#FFD3D0" : "#D62E1F";
    const a11yLabel = errorMessage
      ? `Upload failed: ${errorMessage}. Tap for options.`
      : "Upload failed. Tap for options.";
    return (
      <Pressable
        onPress={onErrorPress}
        hitSlop={6}
        style={fileInlineStyles.failedRow}
        accessibilityRole="button"
        accessibilityLabel={a11yLabel}
      >
        <Feather name="alert-circle" size={14} color={errorColor} />
        <Text style={[fileInlineStyles.failedText, { color: errorColor }]}>
          Failed to send. Tap for options.
        </Text>
      </Pressable>
    );
  }
  const pct = Math.max(0, Math.min(1, progress));
  const display = Math.round(pct * 100);
  const trackBg = isMe ? "rgba(255,255,255,0.25)" : "rgba(0,0,0,0.1)";
  const fillBg = isMe ? "#FFFFFF" : colors.accent;
  const textColor = isMe ? "rgba(255,255,255,0.9)" : colors.textSecondary;
  return (
    <View
      style={fileInlineStyles.container}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: display }}
    >
      <View style={[fileInlineStyles.track, { backgroundColor: trackBg }]}>
        <View
          style={[fileInlineStyles.fill, { width: `${display}%`, backgroundColor: fillBg }]}
        />
      </View>
      <View style={fileInlineStyles.row}>
        <Text style={[fileInlineStyles.label, { color: textColor }]}>
          Uploading… {display}%
        </Text>
        <Pressable
          onPress={onCancel}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Cancel upload"
        >
          <Text style={[fileInlineStyles.cancel, { color: isMe ? "#FFFFFF" : colors.accent }]}>
            Cancel
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const fileInlineStyles = StyleSheet.create({
  container: {
    marginTop: 6,
    gap: 4,
  },
  track: {
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
  },
  fill: {
    height: "100%",
    borderRadius: 2,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  label: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
  },
  cancel: {
    fontSize: 11,
    fontFamily: "Inter_600SemiBold",
  },
  failedRow: {
    marginTop: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  failedText: {
    fontSize: 11,
    fontFamily: "Inter_600SemiBold",
  },
});

function ChatVideoPlayer({ uri, style }: { uri: string; style?: any }) {
  const [localUri, setLocalUri] = useState<string | null>(null);

  useEffect(() => {
    // Videos are stored as a relative or absolute URL pointing at object
    // storage, suffixed with the `#video` discriminator fragment. Strip
    // the fragment before handing it to the native player and resolve
    // relative paths against the configured API base.
    const withoutFragment = uri.split("#", 1)[0];
    const resolved = resolveImageUri(withoutFragment) ?? withoutFragment;
    setLocalUri(resolved || null);
  }, [uri]);

  const player = useVideoPlayer(localUri || "", (p) => {
    p.loop = false;
  });

  if (!localUri) {
    return (
      <View style={[style, { alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.1)" }]}>
        <ActivityIndicator size="small" color="#F49B4D" />
      </View>
    );
  }

  return (
    <VideoView
      player={player}
      style={style}
      allowsPictureInPicture={false}
      nativeControls
    />
  );
}

interface ChatMessage {
  id: number;
  conversationId: number;
  senderId: number;
  text: string;
  imageUrl?: string | null;
  locationLat?: string | null;
  locationLng?: string | null;
  locationName?: string | null;
  replyToId?: number | null;
  replyTo?: { id: number; senderId: number; text: string } | null;
  createdAt: string;
}

export default function ChatScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const { id, receiverId, listingId, shopProductId, otherUserName, otherUserVerified, listingTitle } =
    useLocalSearchParams<{
      id: string;
      receiverId?: string;
      listingId?: string;
      shopProductId?: string;
      otherUserName?: string;
      otherUserVerified?: string;
      listingTitle?: string;
    }>();
  const insets = useSafeAreaInsets();
  const { token, user } = useAuth();
  const { triggerContextualPrompt } = useNotificationPermission();
  const queryClient = useQueryClient();
  const [newMessage, setNewMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [convId, setConvId] = useState<number | null>(id === "new" ? null : parseInt(id));
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [viewingImage, setViewingImage] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [pendingImage, setPendingImage] = useState<{ uri: string; mimeType?: string | null; fileName?: string | null } | null>(null);
  const [pendingVideo, setPendingVideo] = useState<{ uri: string } | null>(null);
  // Per-message in-flight uploads, keyed by the temp message id we inserted
  // into the chat cache. The bubble renderer uses the matching entry to draw
  // a progress overlay + cancel button directly on top of the optimistic
  // message, so the user never has to keep the pre-send modal pinned open
  // waiting for the bytes to finish streaming. The AbortController is
  // captured here so the bubble's cancel button can abort the in-flight
  // request even after the modal that started it has been dismissed.
  // Each entry tracks one in-flight (or already-failed) optimistic upload.
  // `status` flips from "uploading" to "failed" when the upload errors out
  // for a non-cancel reason — at that point the bubble stays on screen with
  // a red error indicator so the sender notices the message didn't actually
  // go through, instead of the bubble silently disappearing the same way it
  // does for a user-initiated cancel.
  type PendingUpload = {
    // "text" entries piggyback on the same pending-uploads bookkeeping the
    // media flows use so the failed-bubble UX (red error indicator +
    // Retry/Delete sheet) is shared across kinds. Text sends don't have a
    // streaming upload to abort, but we still keep an unused
    // AbortController on the entry to keep the shape uniform.
    //
    // "passthrough" covers override-driven sends through `sendMessage`
    // that hand the server an existing imageUrl or a location pair
    // (lat/lng/name) instead of streaming bytes — added in task-224 so
    // location shares and shared-image-URL sends share the same auto-
    // retry + failed-bubble UX as plain text and media uploads.
    kind: "image" | "video" | "file" | "text" | "passthrough";
    progress: number;
    controller: AbortController;
    status: "uploading" | "failed";
    errorMessage?: string;
  };
  const [pendingUploads, setPendingUploads] = useState<Record<number, PendingUpload>>({});
  // Optimistic media bubbles inserted BEFORE a real conversation id exists.
  // When the user opens a brand-new chat (`id === "new"`) and the very first
  // message is a photo/video/file, `convId` is still null at the moment we
  // need to render the placeholder bubble — there's no react-query cache
  // entry to write into yet because `getGetMessagesQueryKey(0)` would be a
  // throwaway key the live query never reads. We stash these temp messages
  // in component state instead, render them via the `messages` memo
  // alongside the (empty) server list, and reconcile them once the upload
  // returns the real conversationId. The renderer picks up the matching
  // entry in `pendingUploads` (keyed by tempId) so the same progress
  // overlay + cancel button flow as for existing conversations works.
  const [pendingNewConvMessages, setPendingNewConvMessages] = useState<
    ChatMessage[]
  >([]);
  const [showRatingModal, setShowRatingModal] = useState(false);
  const inputRef = useRef<TextInput>(null);
  const flatListRef = useRef<FlatList<ChatMessage>>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [showChatMenu, setShowChatMenu] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState<string | null>(null);
  const [reportDescription, setReportDescription] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const { data: conversations } = useGetConversations(undefined, {
    query: {
      enabled: id === "new" && !convId && !!token && !!receiverId && (!!listingId || !!shopProductId),
    },
  });

  useEffect(() => {
    if (id === "new" && !convId && conversations && Array.isArray(conversations)) {
      const rId = parseInt(receiverId || "0");
      const lId = listingId ? parseInt(listingId) : null;
      const spId = shopProductId ? parseInt(shopProductId) : null;
      const existing = (conversations as any[]).find((c: any) => {
        if (c.otherUser?.id !== rId) return false;
        if (lId !== null) return c.listingId === lId;
        if (spId !== null) return c.shopProductId === spId;
        return false;
      });
      if (existing) {
        setConvId(existing.id);
      }
    }
  }, [id, convId, conversations, receiverId, listingId, shopProductId]);

  const { data: reviewEligibility } = useCheckReviewEligibility(convId ?? 0, {
    query: {
      enabled: !!convId && !!token,
    },
  });
  const canReview = reviewEligibility?.canReview === true;
  const alreadyReviewed =
    reviewEligibility?.canReview === false && reviewEligibility?.alreadyReviewed === true;

  const { data: fetchedMessages = [], isLoading: loading, isSuccess: messagesLoaded, refetch: refetchMessages } = useGetMessages(convId ?? 0, {
    query: {
      enabled: !!convId && !!token,
      // Realtime updates arrive via the WebSocket channel in
      // `RealtimeContext`, which invalidates this query on `message:new`.
      // The screen also refetches on focus and when the app returns to the
      // foreground (see effects below) so it self-heals if the socket is
      // disconnected.
      refetchOnWindowFocus: true,
      staleTime: 0,
    },
  });

  const messages: ChatMessage[] = useMemo(() => {
    const serverMsgs = (fetchedMessages as ChatMessage[]).slice().reverse();
    if (pendingNewConvMessages.length === 0) return serverMsgs;
    // Pending temps use negative ids (`-Date.now()`), so they can't collide
    // with real server ids — but we still de-dupe defensively in case a
    // success path hasn't cleared an entry yet by the time the server list
    // refetches with the real message in place.
    const seen = new Set(serverMsgs.map((m) => m.id));
    const stillPending = pendingNewConvMessages.filter((m) => !seen.has(m.id));
    if (stillPending.length === 0) return serverMsgs;
    return [...serverMsgs, ...stillPending];
  }, [fetchedMessages, pendingNewConvMessages]);

  const markedReadRef = useRef<number | null>(null);
  useEffect(() => {
    if (!convId || !token || !messagesLoaded) return;
    if (markedReadRef.current === convId) return;
    markedReadRef.current = convId;
    queryClient.invalidateQueries({ queryKey: getGetUnreadCountQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetConversationsQueryKey() });
    // The OS-level app icon badge is kept in sync from the unread-count
    // query (and realtime `message:new` payloads) — see the badge sync in
    // `RealtimeContext`. We deliberately do NOT optimistically clear the
    // badge to 0 here, because that would briefly show "0" on the icon
    // when other conversations still have unread messages, before the
    // refetch re-applies the correct count.
  }, [convId, token, messagesLoaded, queryClient]);

  useFocusEffect(
    useCallback(() => {
      // Refetch on focus so missed realtime events are caught when returning
      // to this chat (e.g. coming back from another screen).
      if (token && convId) {
        void refetchMessages();
      }
      return () => {
        if (!token) return;
        queryClient.invalidateQueries({ queryKey: getGetUnreadCountQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetConversationsQueryKey() });
      };
    }, [token, convId, refetchMessages, queryClient])
  );

  useEffect(() => {
    if (!token || !convId) return;
    const sub = AppState.addEventListener("change", (state: AppStateStatus) => {
      if (state === "active") {
        // App came back to the foreground — pull a fresh message list in case
        // the realtime socket missed events while we were backgrounded.
        void refetchMessages();
      }
    });
    return () => sub.remove();
  }, [token, convId, refetchMessages]);

  const sendMessageMutation = useSendMessage();
  // Photo / video / file sends bypass the generated react-query mutation
  // hooks because real upload-progress reporting needs per-call options
  // (an AbortController signal + onUploadProgress callback) that the
  // hook-level `request` channel can't provide — orval captures it once at
  // hook construction. We call the bare async functions instead and track
  // pending / progress state locally (pendingUploads keyed by temp id).
  const blockUserMutation = useBlockUser();
  const reportUserMutation = useReportUser();
  const deleteConversationMutation = useDeleteConversation();
  const markConversationReadMutation = useMarkConversationRead();

  // Highest message id from the OTHER party that we've already reported as
  // read for this conversation. Live in a ref so the viewability callback can
  // skip redundant work without re-rendering.
  const reportedReadIdRef = useRef<number>(0);
  const lastReportedConvRef = useRef<number | null>(null);
  // Reset the high-water mark when we switch conversations so a stale id from
  // the previous chat doesn't suppress a legitimate first report. Seed it
  // with whatever the server already has on file (read off the cached
  // conversations list) so reopening a chat doesn't re-report messages we've
  // already acknowledged.
  useEffect(() => {
    if (lastReportedConvRef.current !== convId) {
      let seed = 0;
      if (convId) {
        const convs = queryClient.getQueryData<any[]>(getGetConversationsQueryKey());
        if (Array.isArray(convs)) {
          const match = convs.find((c) => c?.id === convId);
          const serverPointer = Number(match?.lastReadMessageId);
          if (Number.isFinite(serverPointer) && serverPointer > 0) {
            seed = serverPointer;
          }
        }
      }
      reportedReadIdRef.current = seed;
      lastReportedConvRef.current = convId;
    }
  }, [convId, queryClient]);

  const reportRead = useCallback(
    (candidateMessageId: number) => {
      if (!convId || !token) return;
      if (!Number.isFinite(candidateMessageId) || candidateMessageId <= 0) return;
      if (candidateMessageId <= reportedReadIdRef.current) return;
      // Optimistically advance the local high-water mark BEFORE the request
      // resolves so concurrent viewability events don't all fire requests for
      // the same id. The server clamps to messages that actually exist, so a
      // brief over-report is harmless.
      reportedReadIdRef.current = candidateMessageId;
      const targetConvId = convId;
      markConversationReadMutation
        .mutateAsync({
          id: targetConvId,
          data: { lastReadMessageId: candidateMessageId },
        })
        .then(() => {
          // Keep the in-app surfaces (badge, conversation list) in sync with
          // the new pointer. The realtime `conversation:updated` event the
          // server emits also triggers these, but doing it here covers the
          // case where the socket happens to be down.
          queryClient.invalidateQueries({ queryKey: getGetUnreadCountQueryKey() });
          queryClient.invalidateQueries({ queryKey: getGetConversationsQueryKey() });
        })
        .catch((err) => {
          console.warn("[chat] markConversationRead failed:", err);
          // Roll the high-water mark back so a future viewability event will
          // retry. We don't retry inline to avoid hammering a flaky network.
          if (reportedReadIdRef.current === candidateMessageId) {
            reportedReadIdRef.current = Math.max(
              0,
              candidateMessageId - 1,
            );
          }
        });
    },
    [convId, token, markConversationReadMutation, queryClient],
  );

  // The "other user" id, used to filter viewability events to messages that
  // count as unread for *us*. Falls back to inferring the other side from
  // cached messages when receiverId isn't in the route params (e.g. deep
  // links into an existing chat).
  const otherUserIdNum = useMemo(() => {
    const parsed = parseInt(receiverId || "0");
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    const myId = user?.id;
    if (!myId) return null;
    for (const m of messages) {
      if (m.senderId !== myId) return m.senderId;
    }
    return null;
  }, [receiverId, messages, user?.id]);

  // Viewability callback: report the highest other-party message id that has
  // actually crossed the viewport. This is the ONLY path that advances the
  // read pointer for incoming messages — we deliberately do NOT scan loaded
  // messages eagerly, because that would mark messages "read" purely because
  // they exist in the cache (e.g. a new message arriving while the user is
  // scrolled up reading older history). The pointer advances
  // message-by-message as items become visible.
  const viewabilityConfig = useMemo(
    () => ({
      itemVisiblePercentThreshold: 50,
      minimumViewTime: 250,
    }),
    [],
  );
  const onViewableItemsChanged = useRef(
    ({
      viewableItems,
    }: {
      viewableItems: Array<{ item: ChatMessage }>;
    }) => {
      if (!viewableItems || viewableItems.length === 0) return;
      const otherId = otherUserIdNumRef.current;
      if (!otherId) return;
      let highest = 0;
      for (const v of viewableItems) {
        const item = v.item;
        if (item && item.senderId === otherId && item.id > highest) {
          highest = item.id;
        }
      }
      if (highest > 0) {
        reportReadRef.current(highest);
      }
    },
  ).current;

  // Refs so the stable viewability callback can read the latest values
  // without re-creating itself on every render (FlatList doesn't allow
  // changing onViewableItemsChanged after mount).
  const otherUserIdNumRef = useRef<number | null>(otherUserIdNum);
  const reportReadRef = useRef(reportRead);
  useEffect(() => {
    otherUserIdNumRef.current = otherUserIdNum;
  }, [otherUserIdNum]);
  useEffect(() => {
    reportReadRef.current = reportRead;
  }, [reportRead]);

  const { sendTyping } = useRealtime();

  // Track typing state we've already broadcast so we don't spam the socket on
  // every keystroke. We re-arm a timer on every change; if it fires without
  // another change we publish typing:stop.
  const typingActiveRef = useRef(false);
  const typingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handlePickImage = useCallback(async () => {
    setShowAttachMenu(false);
    try {
      // base64 is no longer requested from the picker — chat photos now
      // upload as multipart bytes via /messages/send-image, so the message
      // row only stores a short object-storage URL instead of a 33%-inflated
      // base64 data URI. Mirrors how chat videos and chat files already work.
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.7,
      });
      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        if (asset.uri) {
          setPendingImage({
            uri: asset.uri,
            mimeType: asset.mimeType ?? null,
            fileName: asset.fileName ?? null,
          });
        }
      }
    } catch (e) {
      console.error("Image pick error:", e);
      Alert.alert("Error", "Failed to pick image");
    }
  }, []);

  // Shared helper for the multipart upload paths (photo / video / file).
  // Wires an AbortController + onUploadProgress callback through the shared
  // customFetch so the modal can show a real % bar and the user can cancel
  // mid-flight. Returns whether the upload was aborted (so callers can skip
  // the error toast on a user-initiated cancel).
  const isAbortError = (err: unknown): boolean => {
    if (!err || typeof err !== "object") return false;
    const name = (err as { name?: unknown }).name;
    return name === "AbortError";
  };

  // Cancel an in-flight media/file upload that's currently being shown as a
  // placeholder bubble. The actual cleanup (removing the temp message and
  // the pendingUploads entry) lives in the upload's catch/finally so we have
  // a single source of truth for both user-cancel and network-error paths.
  const cancelPendingUpload = useCallback((tempId: number) => {
    setPendingUploads((prev) => {
      const entry = prev[tempId];
      if (entry) entry.controller.abort();
      return prev;
    });
  }, []);

  // Build the per-request CustomFetchOptions that wires the AbortController
  // signal + progress callback through the shared customFetch. Progress is
  // capped at 0.99 while the upload is still streaming so the bar visibly
  // "settles" to 100% only once the server actually responds.
  const buildUploadOptionsForTemp = useCallback(
    (tempId: number, controller: AbortController): CustomFetchOptions => ({
      signal: controller.signal,
      onUploadProgress: (event) => {
        if (event.total <= 0) return;
        const next = Math.min(0.99, event.ratio);
        setPendingUploads((prev) => {
          const entry = prev[tempId];
          if (!entry) return prev;
          // Avoid re-rendering when the same percent fires multiple times
          // (XHR can emit progress events without the byte count moving).
          if (Math.abs(entry.progress - next) < 0.005) return prev;
          return { ...prev, [tempId]: { ...entry, progress: next } };
        });
      },
    }),
    [],
  );

  // Snap the optimistic bubble's progress bar back to 0% before the
  // silent retry's first byte goes out (task-211). Without this the bar
  // would visibly stick at the first attempt's last reported percentage
  // until the second XHR's first onUploadProgress event lands, making
  // the auto-retry feel like a stalled upload.
  const resetUploadProgress = useCallback((tempId: number) => {
    setPendingUploads((prev) => {
      const entry = prev[tempId];
      if (!entry || entry.progress === 0) return prev;
      return { ...prev, [tempId]: { ...entry, progress: 0 } };
    });
  }, []);

  // Drop a temp bubble and its pending-upload entry together. Used by the
  // cancel and error paths so the placeholder never lingers when its upload
  // didn't produce a real message. Also clears the brand-new-conversation
  // queue so a temp inserted before any convId existed is removed too.
  const removeTempMessage = useCallback(
    (targetConvId: number | null, tempId: number) => {
      if (targetConvId) {
        queryClient.setQueryData(
          getGetMessagesQueryKey(targetConvId),
          (old: any) => {
            if (!old) return old;
            return (old as ChatMessage[]).filter((m) => m.id !== tempId);
          },
        );
      }
      setPendingNewConvMessages((prev) => {
        if (!prev.some((m) => m.id === tempId)) return prev;
        return prev.filter((m) => m.id !== tempId);
      });
      setPendingUploads((prev) => {
        if (!(tempId in prev)) return prev;
        const next = { ...prev };
        delete next[tempId];
        return next;
      });
    },
    [queryClient],
  );

  // Flip a still-pending upload entry into the "failed" state. The temp
  // bubble stays in the chat cache (we deliberately do NOT call
  // removeTempMessage) so the sender can see something went wrong, mirroring
  // WhatsApp / iMessage. The bubble's overlay/inline UI keys off this state
  // to render a red error badge instead of the progress bar.
  const markUploadFailed = useCallback(
    (tempId: number, errorMessage: string) => {
      setPendingUploads((prev) => {
        const entry = prev[tempId];
        if (!entry) return prev;
        return {
          ...prev,
          [tempId]: {
            ...entry,
            status: "failed",
            errorMessage,
            progress: 0,
          },
        };
      });
    },
    [],
  );

  // Surfaced when the user taps the failed-upload indicator on a bubble.
  // Retry is wired up by callers that have the original payload handy
  // (currently text bubbles — see the renderer below); media callers leave
  // it unset and the action is a no-op stub for now (their retry-from-
  // bubble flow is tracked separately). Delete clears the bubble entirely.
  // `title` lets text bubbles show a slightly nicer "Failed to send" header
  // since "Upload failed" reads oddly for a plain text message.
  const presentFailedUploadOptions = useCallback(
    (
      tempId: number,
      targetConvId: number | null,
      errorMessage?: string,
      onRetry?: () => void,
      title?: string,
    ) => {
      Alert.alert(
        title ?? "Upload failed",
        errorMessage || "This message couldn't be sent.",
        [
          {
            text: "Retry",
            onPress: () => {
              if (onRetry) onRetry();
              // Without an onRetry the action is a stub — media bubbles
              // currently fall here; their retry-from-bubble plumbing is
              // tracked in a follow-up task.
            },
          },
          {
            text: "Delete",
            style: "destructive",
            onPress: () => removeTempMessage(targetConvId, tempId),
          },
          { text: "Cancel", style: "cancel" },
        ],
      );
    },
    [removeTempMessage],
  );

  // Swap the temp bubble for the real server message after a successful
  // upload. We rewrite the cache in-place (instead of relying on the
  // refetch alone) so the bubble doesn't blink out and back in between
  // "progress overlay disappears" and "real message arrives from refetch".
  const replaceTempMessage = useCallback(
    (targetConvId: number, tempId: number, real: ChatMessage) => {
      queryClient.setQueryData(
        getGetMessagesQueryKey(targetConvId),
        (old: any) => {
          if (!old) return [real];
          const list = old as ChatMessage[];
          const idx = list.findIndex((m) => m.id === tempId);
          if (idx === -1) {
            // Two paths land here:
            //   1. Realtime already inserted the real message — strip the
            //      temp if it lingers and trust the cache.
            //   2. Brand-new conversation: the temp lived in
            //      `pendingNewConvMessages` (not the cache), and this is
            //      the first write into the freshly-keyed cache. Append
            //      the real message so the bubble doesn't briefly vanish
            //      while the post-success refetch is in flight.
            const withoutTemp = list.filter(
              (m) => m.id !== tempId && m.id !== real.id,
            );
            return [...withoutTemp, real];
          }
          const copy = list.slice();
          copy[idx] = real;
          return copy;
        },
      );
      setPendingNewConvMessages((prev) => {
        if (!prev.some((m) => m.id === tempId)) return prev;
        return prev.filter((m) => m.id !== tempId);
      });
      setPendingUploads((prev) => {
        if (!(tempId in prev)) return prev;
        const next = { ...prev };
        delete next[tempId];
        return next;
      });
    },
    [queryClient],
  );

  const sendMessage = useCallback(async (overrides?: { text?: string; imageUrl?: string; locationLat?: string; locationLng?: string; locationName?: string; replyToId?: number | null }) => {
    const messageText = (overrides?.text ?? newMessage).trim();
    if (!messageText || !token) return;
    if (!overrides) setNewMessage("");
    // Tearing down the typing indicator immediately on send avoids a brief
    // window where the recipient still sees "typing…" right after the
    // message bubble lands.
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    if (typingActiveRef.current && convId) {
      sendTyping(convId, false);
      typingActiveRef.current = false;
    }
    setSending(true);

    const tempId = -Date.now();
    // When `overrides` is provided (e.g. failed-text retry, location share,
    // imageUrl passthrough), the caller is asserting full control over the
    // payload. Falling back to `replyingTo?.id` here would cause a retried
    // non-reply message to silently inherit a NEW reply the user is
    // composing, sending it as a reply to an unrelated bubble. So when
    // overrides are present we use overrides.replyToId verbatim (treating
    // missing/undefined as "no reply"). Only the no-override path (the
    // user pressing Send in the composer) inherits current `replyingTo`.
    const replyId =
      overrides !== undefined
        ? (overrides.replyToId ?? null)
        : (replyingTo?.id ?? null);
    const currentConvId = convId;
    // Pre task-224 only plain text sends (no imageUrl passthrough, no
    // shared location) got the optimistic-bubble + failed-state +
    // auto-retry plumbing the media flows added in task-215 / task-222.
    // Location shares and shared-image-URL passthrough sends silently
    // dropped their temp on failure and skipped the quiet retry, which
    // on a flaky network meant a dropped location share just vanished.
    // Task-224 unifies all `sendMessage` paths under the same
    // pending-uploads bookkeeping so they share the same UX. The
    // `passthrough` kind tags entries that came in via overrides
    // (location coords or an existing imageUrl) so the renderer can
    // reconstruct the right retry payload from the bubble.
    const hasOverridePayload = !!(
      overrides?.imageUrl ||
      overrides?.locationLat ||
      overrides?.locationLng
    );
    const uploadKind: "text" | "passthrough" = hasOverridePayload
      ? "passthrough"
      : "text";

    const tempMsg: ChatMessage = {
      id: tempId,
      // 0 placeholder for the brand-new-conv case — once the server
      // returns the real id we swap the bubble out via replaceTempMessage.
      conversationId: currentConvId ?? 0,
      senderId: user?.id ?? 0,
      text: messageText,
      imageUrl: overrides?.imageUrl ?? null,
      locationLat: overrides?.locationLat ?? null,
      locationLng: overrides?.locationLng ?? null,
      locationName: overrides?.locationName ?? null,
      replyToId: replyId ?? null,
      createdAt: new Date().toISOString(),
    };

    if (currentConvId) {
      queryClient.setQueryData(getGetMessagesQueryKey(currentConvId), (old: any) => {
        if (!old) return [tempMsg];
        return [...(old as ChatMessage[]), tempMsg];
      });
      flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
    } else {
      // Brand-new conversation: there's no react-query cache to write
      // into yet (the messages query is disabled until convId is set), so
      // park the temp alongside the media flow's pendingNewConvMessages.
      // Without this stash, a failed first-message send would have nothing
      // on screen to flip into the red error state. Task-224 widened this
      // from text-only to all sendMessage paths so a first-message
      // location share / imageUrl passthrough also gets an optimistic
      // bubble that can flip to "failed" instead of vanishing.
      setPendingNewConvMessages((prev) => [...prev, tempMsg]);
      flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
    }

    // Hoisted out of the setPendingUploads lambda below so the same
    // controller's `signal` can be passed to `runUploadWithAutoRetry`
    // (task-222 / task-224). The chat composer doesn't expose a cancel
    // affordance for text or override sends today, so the signal will
    // essentially never fire — but keeping the wiring uniform with the
    // media flows means a future "tap to cancel a pending send" feature
    // drops in without re-plumbing the auto-retry helper.
    const sendController = new AbortController();
    setPendingUploads((prev) => ({
      ...prev,
      [tempId]: {
        kind: uploadKind,
        progress: 0,
        controller: sendController,
        status: "uploading",
      },
    }));

    try {
      const body: {
        text: string;
        receiverId: number;
        listingId?: number;
        shopProductId?: number;
        conversationId?: number;
        imageUrl?: string;
        locationLat?: string;
        locationLng?: string;
        locationName?: string;
        replyToId?: number;
      } = {
        text: messageText,
        receiverId: parseInt(receiverId || "0"),
      };
      if (shopProductId) {
        body.shopProductId = parseInt(shopProductId);
      } else if (listingId) {
        body.listingId = parseInt(listingId);
      }
      if (currentConvId) body.conversationId = currentConvId;
      if (overrides?.imageUrl) body.imageUrl = overrides.imageUrl;
      if (overrides?.locationLat) body.locationLat = overrides.locationLat;
      if (overrides?.locationLng) body.locationLng = overrides.locationLng;
      if (overrides?.locationName) body.locationName = overrides.locationName;
      if (replyId) body.replyToId = replyId;

      // All sendMessage paths quietly retry once on flaky-network /
      // transient-server failures before the catch-block flips the
      // optimistic bubble into the failed state (task-222 + task-224).
      // This mirrors the media flow added in task-211 — one transparent
      // second attempt for transient errors (network drop, 5xx,
      // 408/425/429), and an immediate failure for non-transient ones
      // (4xx validation, auth, blocked) so the user-causable rejections
      // still surface the red bubble straight away. Pre task-224 only
      // text sends went through the wrapper; location shares and
      // imageUrl passthrough sends now share it too.
      const data = await runUploadWithAutoRetry(
        () => sendMessageMutation.mutateAsync({ data: body }),
        { signal: sendController.signal },
      );
      const msg = data as ChatMessage;
      if (!currentConvId && msg.conversationId) {
        setConvId(msg.conversationId);
      }

      const resolvedConvId = currentConvId || msg.conversationId;
      if (resolvedConvId) {
        // Swap the temp bubble for the real server message in-place so
        // there's no flicker between "optimistic temp" and "refetched
        // real". replaceTempMessage also clears the pendingUploads /
        // pendingNewConvMessages entries.
        replaceTempMessage(resolvedConvId, tempId, msg);
        queryClient.invalidateQueries({ queryKey: getGetMessagesQueryKey(resolvedConvId) });
      }
      // Only the composer-driven send (no overrides) owns the reply
      // composition state, so only clear it then. Override-driven sends
      // (failed-text retry, location share, imageUrl passthrough) snapshot
      // their own replyToId — touching `replyingTo` here would silently
      // wipe a NEW reply the user is in the middle of composing.
      if (!overrides) {
        setReplyingTo(null);
      }

      // High-intent "aha" moment: the user has just sent a chat message,
      // so a notification reminder ("get pinged when they reply") is now
      // very tangible. The trigger is gated/cooldown-checked inside the
      // context, so calling it on every send is safe — it only fires
      // once per install.
      void triggerContextualPrompt("firstMessage");
    } catch (e) {
      console.error("Failed to send message:", e);
      // Keep the optimistic bubble on screen with a red error indicator
      // (matches the media bubble flow added in task-213) instead of
      // silently dropping it. Task-224 unified this across all
      // sendMessage paths — text, location share, and imageUrl
      // passthrough — so a dropped location share no longer just
      // vanishes on a flaky network. The renderer for each bubble kind
      // surfaces a tap-for-options affordance with Retry / Delete.
      markUploadFailed(tempId, "Failed to send message");
    } finally {
      setSending(false);
    }
  }, [newMessage, token, convId, receiverId, listingId, shopProductId, sendMessageMutation, queryClient, replyingTo, sendTyping, triggerContextualPrompt, user?.id, replaceTempMessage, markUploadFailed]);

  // The actual photo upload work, parameterised by the picked asset +
  // captured replyId so the failure alert's "Try again" button can
  // re-run the same upload without forcing the user to re-pick the
  // file or re-quote the same message. Each call generates a fresh
  // tempId / AbortController so retries get their own optimistic
  // bubble and progress bar (task-209). A ref to this callback is
  // kept below so the retry always invokes the latest closure even
  // if the component re-rendered while the failure alert was on
  // screen (so the freshest convId is picked up).
  const performImageUpload = useCallback(
    async (
      picked: { uri: string; mimeType?: string | null; fileName?: string | null },
      replyId: number | null,
    ) => {
      const tempId = -Date.now();
      const controller = new AbortController();
      const currentConvId = convId;
      const filename = picked.fileName?.trim() || "image.jpg";
      const mimeType = picked.mimeType?.trim() || "image/jpeg";

      const tempMsg: ChatMessage = {
        id: tempId,
        // 0 is a placeholder for the brand-new-conv case; once the upload
        // returns the real id we swap the bubble out via replaceTempMessage,
        // and the renderer doesn't read this field anyway.
        conversationId: currentConvId ?? 0,
        senderId: user?.id ?? 0,
        text: "📷 Photo",
        // The picker URI (file:// / ph:// / content://) is recognised as
        // already-absolute by resolveImageUri and rendered directly by
        // <Image>, so the local preview shows up instantly.
        imageUrl: picked.uri,
        replyToId: replyId ?? null,
        createdAt: new Date().toISOString(),
      };
      if (currentConvId) {
        queryClient.setQueryData(getGetMessagesQueryKey(currentConvId), (old: any) => {
          if (!old) return [tempMsg];
          return [...(old as ChatMessage[]), tempMsg];
        });
      } else {
        // Brand-new conversation: the messages query is disabled until
        // convId is set, so there's no cache to write into yet. Park the
        // temp here and the `messages` memo merges it in with the (empty)
        // server list (task-212).
        setPendingNewConvMessages((prev) => [...prev, tempMsg]);
      }
      flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
      setPendingUploads((prev) => ({
        ...prev,
        [tempId]: { kind: "image", progress: 0, controller, status: "uploading" },
      }));

      try {
        // Wrap the actual send in a single transparent retry on flaky-network
        // / transient server errors (task-211). The same tempId is reused so
        // the optimistic bubble + progress bar stay on-screen throughout —
        // users see one continuous upload, not two — and only a hard failure
        // (or a non-transient rejection) bubbles up to the alert below.
        const newMessage = await runUploadWithAutoRetry(
          () =>
            sendImageMessage(
              {
                image: {
                  uri: picked.uri,
                  name: filename,
                  type: mimeType,
                } as unknown as Blob,
                text: "📷 Photo",
                conversationId: currentConvId ? String(currentConvId) : undefined,
                receiverId: String(receiverId || ""),
                listingId: shopProductId ? undefined : String(listingId || ""),
                shopProductId: shopProductId ? String(shopProductId) : undefined,
                replyToId: replyId ? String(replyId) : undefined,
              },
              buildUploadOptionsForTemp(tempId, controller),
            ),
          {
            signal: controller.signal,
            onRetry: () => resetUploadProgress(tempId),
          },
        );

        if (!currentConvId && newMessage.conversationId) {
          setConvId(newMessage.conversationId);
        }
        const resolvedConvId = currentConvId || newMessage.conversationId;
        if (resolvedConvId) {
          replaceTempMessage(resolvedConvId, tempId, newMessage as ChatMessage);
          // Refetch in the background so any other server-side mutations
          // (e.g. the conversation row's lastMessage* columns getting bumped)
          // still flow through, but the bubble is already showing the real
          // message so there's no visual blink.
          queryClient.invalidateQueries({ queryKey: getGetMessagesQueryKey(resolvedConvId) });
        } else {
          removeTempMessage(currentConvId, tempId);
        }
        // Same "first outbound chat artifact" trigger as text sends.
        void triggerContextualPrompt("firstMessage");
      } catch (e) {
        if (isAbortError(e)) {
          // User-initiated cancel — silent. The server-side handler validates
          // conv membership BEFORE writing to object storage, so an in-flight
          // abort never leaves an orphan blob (the body never finishes
          // streaming, so the upload to object storage never starts).
          removeTempMessage(currentConvId, tempId);
        } else {
          console.error("Send image error:", e);
          const errorMessage = "Failed to send image";
          if (currentConvId) {
            // Keep the optimistic bubble on screen with a red error indicator
            // (task-213) so the upload failure isn't indistinguishable from a
            // user-initiated cancel. Tapping the indicator opens a Retry/Delete
            // sheet via presentFailedUploadOptions.
            markUploadFailed(tempId, errorMessage);
          } else {
            // No conv yet → no bubble to mark; just clean up the orphan
            // pending entry. The toast below still notifies the sender.
            removeTempMessage(currentConvId, tempId);
          }
          // Also surface the immediate "Try again" alert (task-209). Going
          // through the ref keeps the retry bound to the latest closure so
          // it picks up the freshest convId if the component re-rendered
          // while the alert was up.
          Alert.alert(
            "Error",
            errorMessage,
            buildUploadRetryAlertButtons(() => {
              void performImageUploadRef.current(picked, replyId);
            }),
          );
        }
      }
    },
    [convId, receiverId, listingId, shopProductId, user?.id, queryClient, triggerContextualPrompt, buildUploadOptionsForTemp, resetUploadProgress, removeTempMessage, replaceTempMessage, markUploadFailed],
  );

  // Latest-closure ref so the failure alert's "Try again" button always
  // picks up the freshest convId / receiverId / listingId even when the
  // user sat on the alert for a while before tapping. The picked bytes
  // and replyId themselves are snapshotted at first attempt and passed
  // back in as args so retry uses the exact same payload.
  const performImageUploadRef = useRef(performImageUpload);
  useEffect(() => {
    performImageUploadRef.current = performImageUpload;
  }, [performImageUpload]);

  const confirmSendImage = useCallback(() => {
    if (!pendingImage) return;
    const picked = pendingImage;
    // Tear the preview modal down right away so the user is dropped back
    // into the conversation while the bytes upload in the background. The
    // optimistic bubble inserted by performImageUpload carries the live
    // progress UI.
    setPendingImage(null);
    // Snapshot the replyId BEFORE clearing so a later "Try again" still
    // quotes the message the user originally chose to reply to.
    const replyId = replyingTo?.id ?? null;
    setReplyingTo(null);
    void performImageUpload(picked, replyId);
  }, [pendingImage, replyingTo, performImageUpload]);

  const handleCamera = useCallback(async () => {
    setShowAttachMenu(false);
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== "granted") {
        Alert.alert("Permission Denied", "Camera permission is required.");
        return;
      }
      // base64 is no longer requested here — captured photos now upload as
      // multipart bytes via /messages/send-image (videos via /send-video),
      // so encoding the file in-memory as base64 first would just waste RAM
      // on big captures.
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images", "videos"],
        quality: 0.7,
        videoMaxDuration: 15,
        videoQuality: ImagePicker.UIImagePickerControllerQualityType.High,
      });
      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        if (asset.type === "video") {
          // Pre-check the recorded clip against the server's size & mime
          // allowlist so a too-big recording is caught before we burn
          // bandwidth on an upload the API would reject anyway. The picker
          // sometimes omits fileSize, in which case we fall back to the
          // file system to read the on-disk byte length.
          let videoSize: number | null =
            typeof asset.fileSize === "number" ? asset.fileSize : null;
          if (videoSize === null && asset.uri) {
            try {
              const info = await FileSystem.getInfoAsync(asset.uri);
              if (info.exists && typeof info.size === "number") {
                videoSize = info.size;
              }
            } catch {
              // Ignore — we'll let the server be the source of truth.
            }
          }
          const validation = validateChatVideo({
            size: videoSize,
            mimeType: asset.mimeType,
          });
          if (!validation.ok) {
            Alert.alert("Can't send this video", validation.message);
            return;
          }
          setPendingVideo({ uri: asset.uri });
        } else {
          // Photos taken via the camera also flow through the new
          // multipart upload path — no base64 round-trip needed.
          if (asset.uri) {
            setPendingImage({
              uri: asset.uri,
              mimeType: asset.mimeType ?? null,
              fileName: asset.fileName ?? null,
            });
          }
        }
      }
    } catch (e) {
      console.error("Camera error:", e);
      Alert.alert("Error", "Failed to capture");
    }
  }, []);

  // Same shape as performImageUpload — the actual video send work is
  // extracted out so the failure alert's "Try again" button can re-run
  // the upload with the original picked clip + the captured replyId
  // (task-209). Each call gets a fresh tempId / AbortController so
  // retries see their own optimistic bubble + progress bar.
  const performVideoUpload = useCallback(
    async (picked: { uri: string }, replyId: number | null) => {
      const tempId = -Date.now();
      const controller = new AbortController();
      const currentConvId = convId;

      const tempMsg: ChatMessage = {
        id: tempId,
        // 0 placeholder — see performImageUpload for the rationale.
        conversationId: currentConvId ?? 0,
        senderId: user?.id ?? 0,
        text: "🎥 Video",
        // The bubble renderer detects videos by the trailing `#video`
        // fragment, so tag the local picker URI with it. ChatVideoPlayer
        // strips the fragment before resolving and the local file:// /
        // ph:// URI plays directly via the native video view.
        imageUrl: `${picked.uri}#video`,
        replyToId: replyId ?? null,
        createdAt: new Date().toISOString(),
      };
      if (currentConvId) {
        queryClient.setQueryData(getGetMessagesQueryKey(currentConvId), (old: any) => {
          if (!old) return [tempMsg];
          return [...(old as ChatMessage[]), tempMsg];
        });
      } else {
        // First message in a brand-new chat — see performImageUpload (task-212).
        setPendingNewConvMessages((prev) => [...prev, tempMsg]);
      }
      flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
      setPendingUploads((prev) => ({
        ...prev,
        [tempId]: { kind: "video", progress: 0, controller, status: "uploading" },
      }));

      try {
        // One transparent retry on flaky-network / transient server errors
        // (task-211). Same tempId reused so the placeholder bubble + progress
        // bar stay attached across both attempts.
        const newMessage = await runUploadWithAutoRetry(
          () =>
            sendVideoMessage(
              {
                video: {
                  uri: picked.uri,
                  name: "video.mp4",
                  type: "video/mp4",
                } as unknown as Blob,
                conversationId: currentConvId ? String(currentConvId) : undefined,
                receiverId: String(receiverId || ""),
                listingId: shopProductId ? undefined : String(listingId || ""),
                shopProductId: shopProductId ? String(shopProductId) : undefined,
                replyToId: replyId ? String(replyId) : undefined,
              },
              buildUploadOptionsForTemp(tempId, controller),
            ),
          {
            signal: controller.signal,
            onRetry: () => resetUploadProgress(tempId),
          },
        );

        if (!currentConvId && newMessage.conversationId) {
          setConvId(newMessage.conversationId);
        }
        const resolvedConvId = currentConvId || newMessage.conversationId;
        if (resolvedConvId) {
          replaceTempMessage(resolvedConvId, tempId, newMessage as ChatMessage);
          queryClient.invalidateQueries({ queryKey: getGetMessagesQueryKey(resolvedConvId) });
        } else {
          removeTempMessage(currentConvId, tempId);
        }
        // Same "first outbound chat artifact" trigger as text sends.
        void triggerContextualPrompt("firstMessage");
      } catch (e) {
        if (isAbortError(e)) {
          // User-initiated cancel — silent. Same orphan-blob safety as the
          // photo path (see performImageUpload).
          removeTempMessage(currentConvId, tempId);
        } else {
          console.error("Send video error:", e);
          // Mirror the file-attachment path: if the API surfaced a specific
          // reason (e.g. 413 "Video too large…", 400 "Unsupported video type…"),
          // show that to the user instead of the generic fallback so they know
          // exactly why the send was rejected. Pinned by
          // `chatFileLimits.test.ts` → `formatSendVideoErrorMessage`.
          const errorMessage = formatSendVideoErrorMessage(e);
          if (currentConvId) {
            // Keep the optimistic bubble visible with a red error indicator
            // (task-213) so the upload failure isn't indistinguishable from a
            // user-initiated cancel.
            markUploadFailed(tempId, errorMessage);
          } else {
            removeTempMessage(currentConvId, tempId);
          }
          // The "Try again" button re-runs the same upload (task-209).
          Alert.alert(
            "Error",
            errorMessage,
            buildUploadRetryAlertButtons(() => {
              void performVideoUploadRef.current(picked, replyId);
            }),
          );
        }
      }
    },
    [convId, receiverId, listingId, shopProductId, user?.id, queryClient, triggerContextualPrompt, buildUploadOptionsForTemp, resetUploadProgress, removeTempMessage, replaceTempMessage, markUploadFailed],
  );

  const performVideoUploadRef = useRef(performVideoUpload);
  useEffect(() => {
    performVideoUploadRef.current = performVideoUpload;
  }, [performVideoUpload]);

  const confirmSendVideo = useCallback(() => {
    if (!pendingVideo) return;
    const picked = pendingVideo;
    // Drop the modal immediately and let the placeholder bubble carry the
    // upload progress (see confirmSendImage for the rationale).
    setPendingVideo(null);
    const replyId = replyingTo?.id ?? null;
    setReplyingTo(null);
    void performVideoUpload(picked, replyId);
  }, [pendingVideo, replyingTo, performVideoUpload]);

  // Same shape as performImageUpload / performVideoUpload — extracted
  // out of handlePickFile so the failure alert's "Try again" button can
  // re-run the same file upload without forcing the user to re-open the
  // document picker. The picked file's uri / name / mimeType + the
  // captured replyId are passed in directly so retry uses the exact same
  // payload + reply context the user chose. See task-209.
  const performFileUpload = useCallback(
    async (
      file: { uri: string; name: string; mimeType: string | null },
      replyId: number | null,
    ) => {
      const tempId = -Date.now();
      const controller = new AbortController();
      const currentConvId = convId;

      const tempMsg: ChatMessage = {
        id: tempId,
        // 0 is a placeholder for the brand-new-conv case; once the upload
        // returns the real id we swap the bubble out via replaceTempMessage,
        // and the renderer doesn't read this field anyway.
        conversationId: currentConvId ?? 0,
        senderId: user?.id ?? 0,
        text: `${FILE_TEXT_PREFIX}${file.name}`,
        // The bubble renderer keys file detection on `imageUrl` being
        // truthy + the "📎 File: " prefix, so we stash the picker URI
        // here. The bubble disables tap-to-open while the upload is in
        // flight (see renderMessage) so we don't try to share a local
        // cache file the user can't actually open yet.
        imageUrl: file.uri,
        replyToId: replyId ?? null,
        createdAt: new Date().toISOString(),
      };
      if (currentConvId) {
        queryClient.setQueryData(getGetMessagesQueryKey(currentConvId), (old: any) => {
          if (!old) return [tempMsg];
          return [...(old as ChatMessage[]), tempMsg];
        });
      } else {
        // Brand-new conversation: the messages query is disabled until
        // convId is set, so there's no cache to write into yet. Park the
        // temp here and the `messages` memo merges it in with the (empty)
        // server list (task-212).
        setPendingNewConvMessages((prev) => [...prev, tempMsg]);
      }
      flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
      setPendingUploads((prev) => ({
        ...prev,
        [tempId]: { kind: "file", progress: 0, controller, status: "uploading" },
      }));

      try {
        // One transparent retry on flaky-network / transient server errors
        // (task-211). Same tempId reused so the placeholder bubble + progress
        // bar stay attached across both attempts.
        const newMessage = await runUploadWithAutoRetry(
          () =>
            sendFileMessage(
              {
                file: {
                  uri: file.uri,
                  name: file.name,
                  type: file.mimeType || "application/octet-stream",
                } as unknown as Blob,
                fileName: file.name,
                conversationId: currentConvId ? String(currentConvId) : undefined,
                receiverId: String(receiverId || ""),
                listingId: shopProductId ? undefined : String(listingId || ""),
                shopProductId: shopProductId ? String(shopProductId) : undefined,
                replyToId: replyId ? String(replyId) : undefined,
              },
              buildUploadOptionsForTemp(tempId, controller),
            ),
          {
            signal: controller.signal,
            onRetry: () => resetUploadProgress(tempId),
          },
        );

        if (!currentConvId && newMessage.conversationId) {
          setConvId(newMessage.conversationId);
        }
        const resolvedConvId = currentConvId || newMessage.conversationId;
        if (resolvedConvId) {
          replaceTempMessage(resolvedConvId, tempId, newMessage as ChatMessage);
          queryClient.invalidateQueries({ queryKey: getGetMessagesQueryKey(resolvedConvId) });
        } else {
          removeTempMessage(currentConvId, tempId);
        }
        // Same "first outbound chat artifact" trigger as text sends.
        void triggerContextualPrompt("firstMessage");
      } catch (e) {
        if (isAbortError(e)) {
          // User-initiated cancel from the bubble — drop quietly.
          removeTempMessage(currentConvId, tempId);
        } else {
          console.error("Send file error:", e);
          // The API returns a friendly `error` string for 413 (too large)
          // and 400 (unsupported type) responses — surface it so the sender
          // understands exactly why the upload was rejected instead of
          // seeing a generic "Failed to send file" toast. Pinned by
          // `chatFileLimits.test.ts` → `formatSendFileAlert`.
          const { title, message } = formatSendFileAlert(e);
          if (currentConvId) {
            // Keep the file bubble visible with an inline failed indicator
            // (task-213); tapping it opens the same Retry/Delete sheet the
            // media overlays use.
            markUploadFailed(tempId, message);
          } else {
            removeTempMessage(currentConvId, tempId);
          }
          // The "Try again" button re-runs the same upload (task-209).
          Alert.alert(
            title,
            message,
            buildUploadRetryAlertButtons(() => {
              void performFileUploadRef.current(file, replyId);
            }),
          );
        }
      }
    },
    [convId, receiverId, listingId, shopProductId, user?.id, queryClient, triggerContextualPrompt, buildUploadOptionsForTemp, resetUploadProgress, removeTempMessage, replaceTempMessage, markUploadFailed],
  );

  const performFileUploadRef = useRef(performFileUpload);
  useEffect(() => {
    performFileUploadRef.current = performFileUpload;
  }, [performFileUpload]);

  const handlePickFile = useCallback(async () => {
    setShowAttachMenu(false);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: "*/*",
        copyToCacheDirectory: true,
      });
      if (!result.canceled && result.assets[0]) {
        const file = result.assets[0];

        // Pre-validate against the same size & mime allowlist the server
        // enforces, so users see a clear message instantly without burning
        // bandwidth on an upload the API would reject anyway.
        const validation = validateChatFile({
          size: file.size,
          mimeType: file.mimeType,
        });
        if (!validation.ok) {
          Alert.alert("Can't send this file", validation.message);
          return;
        }

        // Snapshot the active replyId BEFORE clearing so a later
        // "Try again" still quotes the message the user originally
        // chose to reply to.
        const replyId = replyingTo?.id ?? null;
        setReplyingTo(null);
        await performFileUpload(
          {
            uri: file.uri,
            name: file.name,
            mimeType: file.mimeType ?? null,
          },
          replyId,
        );
      }
    } catch (e) {
      console.error("File pick error:", e);
      Alert.alert("Error", "Failed to pick file");
    }
  }, [replyingTo, performFileUpload]);

  // Identify file/document attachments by the marker the server prefixes
  // onto every send-file message ("📎 File: <name>"). This deliberately
  // ignores the URL shape so it works for both legacy base64 data-URI
  // messages and the newer object-storage URLs the server now persists.
  const FILE_TEXT_PREFIX = "📎 File: ";
  const isFileMessage = (msg: { text: string; imageUrl?: string | null }) =>
    Boolean(msg.imageUrl) && msg.text.startsWith(FILE_TEXT_PREFIX);

  const openFile = useCallback(async (uri: string, filename: string) => {
    try {
      const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
      const localPath = `${FileSystem.cacheDirectory}${safeName}`;
      let mimeType = "application/octet-stream";

      // Document attachments are now always served from object storage:
      // resolve relative paths against the configured API base URL, then
      // download the bytes locally so we can hand them off to the OS
      // share sheet. The legacy `data:` data-URI fallback was removed
      // after the historical base64 rows were migrated.
      const absoluteUrl = resolveImageUri(uri) || uri;
      const downloaded = await FileSystem.downloadAsync(
        absoluteUrl,
        localPath,
      );
      mimeType =
        (downloaded.headers["content-type"] as string | undefined) ||
        (downloaded.headers["Content-Type"] as string | undefined) ||
        mimeType;

      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(localPath, { mimeType, dialogTitle: `Open ${filename}` });
      } else {
        await Linking.openURL(localPath);
      }
    } catch (e) {
      console.error("Open file error:", e);
      Alert.alert("Error", "Could not open this file");
    }
  }, []);

  const scrollToMessage = useCallback((messageId: number) => {
    const index = messages.findIndex((m) => m.id === messageId);
    if (index !== -1 && flatListRef.current) {
      flatListRef.current.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
    }
  }, [messages]);

  const handleShareLocation = useCallback(() => {
    setShowAttachMenu(false);
    (globalThis as any).__locationPickerCallback = async (data: { lat: string; lng: string; name: string }) => {
      (globalThis as any).__locationPickerCallback = null;
      await sendMessage({
        text: `📍 ${data.name}`,
        locationLat: data.lat,
        locationLng: data.lng,
        locationName: data.name,
      });
    };
    router.push("/location-picker");
  }, [sendMessage]);

  const formatTime = (dateStr: string) => {
    const date = new Date(dateStr);
    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  };

  const formatDateSeparator = (dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today.getTime() - 86400000);
    const msgDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());

    if (msgDay.getTime() === today.getTime()) return "Today";
    if (msgDay.getTime() === yesterday.getTime()) return "Yesterday";
    return date.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: date.getFullYear() !== now.getFullYear() ? "numeric" : undefined });
  };

  const shouldShowDateSeparator = (index: number) => {
    if (index >= messages.length - 1) return true;
    const current = new Date(messages[index].createdAt);
    const next = new Date(messages[index + 1].createdAt);
    return current.toDateString() !== next.toDateString();
  };

  const openMap = (lat: string, lng: string, name?: string | null) => {
    const label = name ? encodeURIComponent(name) : `${lat},${lng}`;
    const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
    const appleMapsUrl = `maps:0,0?q=${label}@${lat},${lng}`;
    const geoUrl = `geo:${lat},${lng}?q=${lat},${lng}(${label})`;

    if (Platform.OS === "ios") {
      Alert.alert("Open Location", "Choose how to view this location", [
        { text: "Apple Maps", onPress: () => Linking.openURL(appleMapsUrl) },
        { text: "Google Maps", onPress: () => Linking.openURL(googleMapsUrl) },
        { text: "Cancel", style: "cancel" },
      ]);
    } else if (Platform.OS === "android") {
      Alert.alert("Open Location", "Choose how to view this location", [
        { text: "Maps App", onPress: () => Linking.openURL(geoUrl) },
        { text: "Google Maps (Browser)", onPress: () => Linking.openURL(googleMapsUrl) },
        { text: "Cancel", style: "cancel" },
      ]);
    } else {
      Linking.openURL(googleMapsUrl);
    }
  };

  const handleLongPress = (item: ChatMessage) => {
    const options: Array<{ text: string; onPress?: () => void; style?: "cancel" | "destructive" }> = [];

    if (item.text && !item.imageUrl && !item.locationLat) {
      options.push({
        text: "Copy Text",
        onPress: async () => {
          await Clipboard.setStringAsync(item.text);
        },
      });
    }

    options.push({
      text: "Reply",
      onPress: () => {
        setReplyingTo(item);
        inputRef.current?.focus();
      },
    });

    options.push({ text: "Cancel", style: "cancel" });

    Alert.alert("Message", undefined, options);
  };

  // Videos are tagged by the `#video` URL fragment marker the server
  // appends to chat-video object URLs.
  const isVideoUrl = (url: string) => url.includes("#video");

  const getReplyPreviewText = (msg: ChatMessage) => {
    if (msg.imageUrl && isVideoUrl(msg.imageUrl)) return "🎥 Video";
    if (isFileMessage(msg)) return msg.text;
    if (msg.imageUrl) return "📷 Photo";
    if (msg.locationLat) return `📍 ${msg.locationName || "Location"}`;
    return msg.text;
  };

  const getReplyToSenderName = (senderId: number) => {
    if (senderId === user?.id) return "You";
    return otherUserName || "Them";
  };

  const otherUserId = useMemo(() => {
    if (receiverId) return parseInt(receiverId);
    if (messages && Array.isArray(messages) && messages.length > 0 && user?.id) {
      const otherMsg = (messages as ChatMessage[]).find((m) => m.senderId !== user.id);
      if (otherMsg) return otherMsg.senderId;
    }
    return null;
  }, [receiverId, messages, user?.id]);

  const typingUserIds = useConversationTyping(convId);
  const lastReadIdFromEvents = useConversationLastRead(convId);
  const isOtherTyping = useMemo(() => {
    if (!otherUserId) return typingUserIds.length > 0;
    return typingUserIds.includes(otherUserId);
  }, [typingUserIds, otherUserId]);

  useEffect(() => {
    return () => {
      if (typingStopTimerRef.current) {
        clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (typingActiveRef.current && convId) {
        sendTyping(convId, false);
        typingActiveRef.current = false;
      }
    };
  }, [convId, sendTyping]);

  const handleInputChange = useCallback(
    (text: string) => {
      setNewMessage(text);
      if (!convId) return;
      const hasContent = text.trim().length > 0;
      if (hasContent) {
        if (!typingActiveRef.current) {
          typingActiveRef.current = true;
          sendTyping(convId, true);
        }
        if (typingStopTimerRef.current) {
          clearTimeout(typingStopTimerRef.current);
        }
        typingStopTimerRef.current = setTimeout(() => {
          typingStopTimerRef.current = null;
          if (typingActiveRef.current && convId) {
            sendTyping(convId, false);
            typingActiveRef.current = false;
          }
        }, 3500);
      } else if (typingActiveRef.current) {
        if (typingStopTimerRef.current) {
          clearTimeout(typingStopTimerRef.current);
          typingStopTimerRef.current = null;
        }
        sendTyping(convId, false);
        typingActiveRef.current = false;
      }
    },
    [convId, sendTyping],
  );

  const stopTypingNow = useCallback(() => {
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    if (typingActiveRef.current && convId) {
      sendTyping(convId, false);
      typingActiveRef.current = false;
    }
  }, [convId, sendTyping]);

  // The id of the most recent message *I* sent — used to position the
  // "Seen" tick on the latest outgoing bubble only.
  const lastSentMessageId = useMemo(() => {
    if (!user?.id) return null;
    for (const m of messages) {
      if (m.senderId === user.id) return m.id;
    }
    return null;
  }, [messages, user?.id]);

  // True if the other user has read at least up to lastSentMessageId.
  // The pointer comes from the live `message:read` event stream, seeded
  // on cold start from `otherLastReadMessageId` on the conversations
  // payload (see RealtimeContext).
  const lastSentMessageRead = useMemo(() => {
    if (lastSentMessageId == null) return false;
    return lastReadIdFromEvents >= lastSentMessageId;
  }, [lastSentMessageId, lastReadIdFromEvents]);

  const handleBlockUser = () => {
    setShowChatMenu(false);
    Alert.alert(
      "Block User",
      `Are you sure you want to block ${otherUserName || "this user"}? You won't receive messages from them anymore.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Block",
          style: "destructive",
          onPress: async () => {
            if (!otherUserId || !token) {
              Alert.alert("Error", "Unable to block this user right now");
              return;
            }
            try {
              await blockUserMutation.mutateAsync({ id: otherUserId });
              Alert.alert("Blocked", `${otherUserName || "User"} has been blocked.`);
              queryClient.invalidateQueries({ queryKey: getGetConversationsQueryKey() });
              queryClient.invalidateQueries({ queryKey: getGetUnreadCountQueryKey() });
              router.back();
            } catch {
              Alert.alert("Error", "Failed to block user");
            }
          },
        },
      ]
    );
  };

  const handleDeleteChat = () => {
    setShowChatMenu(false);
    Alert.alert(
      "Delete Chat",
      "Are you sure you want to delete this entire conversation? This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            if (!convId || !token) {
              Alert.alert("Error", "Unable to delete this conversation right now");
              return;
            }
            try {
              await deleteConversationMutation.mutateAsync({ id: convId });
              queryClient.invalidateQueries({ queryKey: getGetConversationsQueryKey() });
              queryClient.invalidateQueries({ queryKey: getGetUnreadCountQueryKey() });
              router.back();
            } catch {
              Alert.alert("Error", "Failed to delete conversation");
            }
          },
        },
      ]
    );
  };

  const handleReportUser = () => {
    setShowChatMenu(false);
    setReportReason(null);
    setReportDescription("");
    setShowReportModal(true);
  };

  const submitReport = async () => {
    if (!reportReason || !otherUserId || !token) return;
    setSubmittingReport(true);
    try {
      await reportUserMutation.mutateAsync({
        id: otherUserId,
        data: {
          reason: reportReason,
          description: reportReason === "Other" ? reportDescription.trim() : null,
        },
      });
      setShowReportModal(false);
      Alert.alert("Report Submitted", "Thank you. We will review your report.");
    } catch {
      Alert.alert("Error", "Failed to submit report");
    } finally {
      setSubmittingReport(false);
    }
  };

  const REPORT_REASONS = [
    { key: "spam", label: "Spam", desc: "Irrelevant or unwanted messages" },
    { key: "harassment", label: "Insulting or Threatening", desc: "Abusive, threatening or intimidating behaviour" },
    { key: "offensive", label: "Offensive Content", desc: "Offensive, abusive or obscene messages" },
    { key: "Other", label: "Other", desc: "Something else" },
  ];

  const renderReplyPreview = (replyTo: { id: number; senderId: number; text: string }, isMe: boolean) => (
    <Pressable
      onPress={() => scrollToMessage(replyTo.id)}
      style={[styles.replyPreviewInBubble, isMe ? styles.replyPreviewInMyBubble : styles.replyPreviewInTheirBubble]}
    >
      <Text style={[styles.replyPreviewSender, isMe && { color: "rgba(255,255,255,0.8)" }]}>
        {getReplyToSenderName(replyTo.senderId)}
      </Text>
      <Text style={[styles.replyPreviewText, isMe && { color: "rgba(255,255,255,0.7)" }]} numberOfLines={1}>
        {replyTo.text}
      </Text>
    </Pressable>
  );

  const renderMessage = ({ item, index }: { item: ChatMessage; index: number }) => {
    const isMe = item.senderId === user?.id;
    const showDateSeparator = shouldShowDateSeparator(index);
    // If this bubble corresponds to an in-flight optimistic upload, the
    // matching entry in `pendingUploads` carries its live progress (0-1)
    // and the AbortController for the cancel button rendered on top of
    // the bubble. The temp message id (a negative number) is the lookup
    // key — once the real server message lands, the cache swap removes
    // the temp row and this lookup naturally becomes undefined.
    const pendingUpload = pendingUploads[item.id];
    const showSeenTick = isMe && item.id === lastSentMessageId && lastSentMessageRead;
    const seenTick = showSeenTick ? (
      <View style={styles.seenRow}>
        <Feather name="check" size={11} color={colors.accent} style={{ marginRight: -4 }} />
        <Feather name="check" size={11} color={colors.accent} />
        <Text style={styles.seenText}>Seen</Text>
      </View>
    ) : null;

    const dateSeparator = showDateSeparator ? (
      <View style={styles.dateSeparatorWrap}>
        <View style={styles.dateSeparatorLine} />
        <Text style={styles.dateSeparatorText}>{formatDateSeparator(item.createdAt)}</Text>
        <View style={styles.dateSeparatorLine} />
      </View>
    ) : null;

    let messageBubble: React.ReactNode;

    if (item.locationLat && item.locationLng) {
      const lat = parseFloat(item.locationLat);
      const lng = parseFloat(item.locationLng);
      const zoom = 15;
      const n = Math.pow(2, zoom);
      const exactTileX = ((lng + 180) / 360) * n;
      const latRad = lat * Math.PI / 180;
      const exactTileY = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n;
      const centerTileX = Math.floor(exactTileX);
      const centerTileY = Math.floor(exactTileY);

      const TILE_SIZE = 256;
      const COLS = 3;
      const ROWS = 3;
      const MAP_W = 260;
      const MAP_H = 180;

      const tiles: { x: number; y: number }[] = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          tiles.push({ x: centerTileX + dx, y: centerTileY + dy });
        }
      }

      const fracX = exactTileX - centerTileX;
      const fracY = exactTileY - centerTileY;
      const gridLeft = -(1 + fracX) * TILE_SIZE + MAP_W / 2;
      const gridTop = -(1 + fracY) * TILE_SIZE + MAP_H / 2;

      // Location-share sends go through `sendMessage` with override
      // payloads; on a final failure their pending entry flips to
      // `kind: "passthrough", status: "failed"` (task-224). The bubble
      // stays on screen with the same red overlay used by media uploads
      // so a dropped location share doesn't silently vanish on a flaky
      // network. Tapping the overlay opens the Retry/Delete sheet, with
      // Retry re-running `sendMessage` with the SAME location coords
      // captured from the temp bubble itself.
      const isLocationFailed =
        pendingUpload?.kind === "passthrough" && pendingUpload.status === "failed";
      messageBubble = (
        <View style={[styles.messageBubbleWrap, isMe && styles.myMessageWrap]}>
          <Pressable
            style={[styles.messageBubble, isMe ? styles.myMessage : styles.theirMessage, { padding: 4, overflow: "hidden", maxWidth: 280 }]}
            onPress={isLocationFailed ? undefined : () => openMap(item.locationLat!, item.locationLng!, item.locationName)}
            onLongPress={() => handleLongPress(item)}
          >
            {item.replyTo && (
              <View style={{ paddingHorizontal: 10, paddingTop: 6 }}>
                {renderReplyPreview(item.replyTo, isMe)}
              </View>
            )}
            <View style={[styles.locationMapContainer, { width: MAP_W, height: MAP_H }]}>
              <View style={{ position: "absolute", left: gridLeft, top: gridTop, flexDirection: "row", flexWrap: "wrap", width: TILE_SIZE * COLS }}>
                {tiles.map((t) => (
                  <Image
                    key={`${t.x}-${t.y}`}
                    source={{ uri: `https://tile.openstreetmap.org/${zoom}/${t.x}/${t.y}.png`, headers: { "User-Agent": "KUFAApp/1.0" } }}
                    style={{ width: TILE_SIZE, height: TILE_SIZE }}
                    contentFit="cover"
                  />
                ))}
              </View>
              <View style={styles.locationPinOverlay}>
                <View style={styles.locationPinMarker}>
                  <Feather name="map-pin" size={24} color={colors.white} />
                </View>
                <View style={styles.locationPinShadow} />
              </View>
              {isLocationFailed && (
                <MediaUploadOverlay
                  progress={0}
                  status="failed"
                  errorMessage={pendingUpload!.errorMessage}
                  onCancel={() => {}}
                  onErrorPress={() =>
                    presentFailedUploadOptions(
                      item.id,
                      item.conversationId,
                      pendingUpload!.errorMessage,
                      () => {
                        // Snapshot the bubble's payload BEFORE removing
                        // the temp so the retry re-sends the exact same
                        // location coords/name (not the composer's
                        // current text or `replyingTo`).
                        const retryLat = item.locationLat ?? undefined;
                        const retryLng = item.locationLng ?? undefined;
                        const retryName = item.locationName ?? undefined;
                        const retryText = item.text;
                        const retryReplyId = item.replyToId ?? null;
                        removeTempMessage(item.conversationId, item.id);
                        void sendMessage({
                          text: retryText,
                          locationLat: retryLat,
                          locationLng: retryLng,
                          locationName: retryName,
                          replyToId: retryReplyId,
                        });
                      },
                      "Failed to send",
                    )
                  }
                />
              )}
            </View>
            <View style={styles.locationInfoBar}>
              <Feather name="map-pin" size={14} color={isMe ? "rgba(255,255,255,0.8)" : colors.accent} />
              <Text style={[styles.locationInfoText, isMe && { color: colors.white }]} numberOfLines={2}>
                {item.locationName || "Shared Location"}
              </Text>
            </View>
            <Text style={[styles.messageTime, isMe && styles.myMessageTime, !isMe && styles.theirMessageMeta, { paddingHorizontal: 8 }]}>
              {formatTime(item.createdAt)}
            </Text>
          </Pressable>
        </View>
      );
    } else if (item.imageUrl && isVideoUrl(item.imageUrl)) {
      // True while the bubble has an in-flight OR already-failed video
      // upload — both states should suppress the native player (failed
      // bytes never made it to the server, so the local URI is the only
      // playable copy and we'd rather keep the surface stable for the
      // overlay).
      const hasPendingVideo = pendingUpload?.kind === "video";
      messageBubble = (
        <View style={[styles.messageBubbleWrap, isMe && styles.myMessageWrap]}>
          <Pressable
            style={[styles.messageBubble, isMe ? styles.myMessage : styles.theirMessage, { padding: 2, overflow: "hidden" }]}
            onLongPress={() => handleLongPress(item)}
          >
            {item.replyTo && (
              <View style={{ paddingHorizontal: 10, paddingTop: 6 }}>
                {renderReplyPreview(item.replyTo, isMe)}
              </View>
            )}
            <View style={styles.videoContainer}>
              {hasPendingVideo ? (
                // Suppress the native video player while uploading: the
                // local picker URI plays fine but the controls would race
                // with the in-progress XHR if the user hit play. A static
                // placeholder keeps the bubble's footprint stable so the
                // overlay stays the same size as the eventual video.
                <View style={[styles.messageVideo, styles.uploadingMediaPlaceholder]}>
                  <Feather name="video" size={28} color="rgba(255,255,255,0.7)" />
                </View>
              ) : (
                <ChatVideoPlayer uri={item.imageUrl} style={styles.messageVideo} />
              )}
              <View style={styles.videoOverlayLabel}>
                <Feather name="video" size={12} color={colors.white} />
              </View>
              {pendingUpload && (
                <MediaUploadOverlay
                  progress={pendingUpload.progress}
                  onCancel={() => cancelPendingUpload(item.id)}
                  status={pendingUpload.status}
                  errorMessage={pendingUpload.errorMessage}
                  onErrorPress={() =>
                    presentFailedUploadOptions(
                      item.id,
                      item.conversationId,
                      pendingUpload.errorMessage,
                    )
                  }
                />
              )}
            </View>
            <Text style={[styles.messageTime, isMe && styles.myMessageTime, { paddingHorizontal: 8, paddingBottom: 4, paddingTop: 2 }]}>
              {formatTime(item.createdAt)}
            </Text>
          </Pressable>
        </View>
      );
    } else if (isFileMessage(item)) {
      const fileName = item.text.startsWith(FILE_TEXT_PREFIX)
        ? item.text.slice(FILE_TEXT_PREFIX.length)
        : item.text;
      // True for both in-flight and failed file uploads. Either way the
      // file isn't actually available on the server yet, so tap-to-open
      // would point at a local cache path the receiver couldn't share.
      const hasPendingFile = pendingUpload?.kind === "file";
      const isFileUploading = hasPendingFile && pendingUpload!.status === "uploading";
      const isFileFailed = hasPendingFile && pendingUpload!.status === "failed";
      const fileTapHint = isFileUploading
        ? "Uploading…"
        : isFileFailed
          ? "Not sent"
          : "Tap to open";
      messageBubble = (
        <View style={[styles.messageBubbleWrap, isMe && styles.myMessageWrap]}>
          <Pressable
            style={[styles.messageBubble, isMe ? styles.myMessage : styles.theirMessage]}
            // Don't try to open the local cache file before it's been
            // accepted by the server — `openFile` would download from a
            // local path that may not be shareable yet, and the bubble's
            // explicit Cancel/error control inside the inline UI is the
            // supported way to abort or recover.
            onPress={hasPendingFile ? undefined : () => openFile(item.imageUrl!, fileName)}
            onLongPress={() => handleLongPress(item)}
          >
            {item.replyTo && renderReplyPreview(item.replyTo, isMe)}
            <View style={styles.fileMessageRow}>
              <View style={[styles.fileIconWrap, isMe && { backgroundColor: "rgba(255,255,255,0.25)" }]}>
                <Feather name="file-text" size={20} color={isMe ? colors.white : colors.primary} />
              </View>
              <View style={styles.fileNameWrap}>
                <Text style={styles.fileNameText} numberOfLines={2}>
                  {fileName}
                </Text>
                <Text style={styles.fileTapText}>{fileTapHint}</Text>
              </View>
            </View>
            {hasPendingFile && (
              <FileUploadInline
                progress={pendingUpload!.progress}
                onCancel={() => cancelPendingUpload(item.id)}
                isMe={isMe}
                colors={colors}
                status={pendingUpload!.status}
                errorMessage={pendingUpload!.errorMessage}
                onErrorPress={() =>
                  presentFailedUploadOptions(
                    item.id,
                    item.conversationId,
                    pendingUpload!.errorMessage,
                  )
                }
              />
            )}
            <Text style={[styles.messageTime, isMe && styles.myMessageTime, !isMe && styles.theirMessageMeta]}>
              {formatTime(item.createdAt)}
            </Text>
          </Pressable>
        </View>
      );
    } else if (item.imageUrl) {
      // Resolve relative object-storage paths (the new send-image upload
      // path persists `/api/storage/objects/uploads/<id>`) against the
      // configured API base URL. Legacy `data:image/...;base64,...` rows
      // are recognized by `resolveImageUri` as already-absolute and pass
      // through unchanged so old conversations keep rendering.
      const resolvedImageUri = resolveImageUri(item.imageUrl) ?? item.imageUrl;
      // True for both in-flight and failed image uploads; the overlay
      // covers the preview either way.
      const hasPendingImage = pendingUpload?.kind === "image";
      // Pass-through imageUrl sends (sendMessage with `overrides.imageUrl`)
      // don't stream bytes — the URL is already on the server — so we only
      // surface the failed overlay, never the in-flight progress one
      // (task-224). Same Retry/Delete sheet as the streaming-image path,
      // but Retry re-runs `sendMessage` with the captured imageUrl.
      const isPassthroughImageFailed =
        pendingUpload?.kind === "passthrough" && pendingUpload.status === "failed";
      const showImageOverlay = hasPendingImage || isPassthroughImageFailed;
      const suppressImageTap = hasPendingImage || isPassthroughImageFailed;
      messageBubble = (
        <View style={[styles.messageBubbleWrap, isMe && styles.myMessageWrap]}>
          <Pressable
            style={[styles.messageBubble, isMe ? styles.myMessage : styles.theirMessage, { padding: 4 }]}
            // Don't open the full-screen viewer for an image whose bytes
            // are still in flight (or already failed) — the overlay's
            // cancel/error tap is the intended interaction.
            onPress={suppressImageTap ? undefined : () => setViewingImage(resolvedImageUri)}
            onLongPress={() => handleLongPress(item)}
          >
            {item.replyTo && (
              <View style={{ paddingHorizontal: 10, paddingTop: 6 }}>
                {renderReplyPreview(item.replyTo, isMe)}
              </View>
            )}
            <View style={styles.uploadingImageWrap}>
              <Image
                source={{ uri: resolvedImageUri }}
                style={styles.messageImage}
                contentFit="cover"
              />
              {showImageOverlay && (
                <MediaUploadOverlay
                  progress={pendingUpload!.progress}
                  onCancel={() => cancelPendingUpload(item.id)}
                  status={pendingUpload!.status}
                  errorMessage={pendingUpload!.errorMessage}
                  onErrorPress={() =>
                    presentFailedUploadOptions(
                      item.id,
                      item.conversationId,
                      pendingUpload!.errorMessage,
                      isPassthroughImageFailed
                        ? () => {
                            // Snapshot the bubble's imageUrl + reply
                            // pointer before dropping the temp so the
                            // retry re-sends the EXACT same payload
                            // instead of falling back to the composer
                            // text or inheriting the user's currently-
                            // composed `replyingTo`.
                            const retryImageUrl = item.imageUrl ?? undefined;
                            const retryText = item.text;
                            const retryReplyId = item.replyToId ?? null;
                            removeTempMessage(item.conversationId, item.id);
                            void sendMessage({
                              text: retryText,
                              imageUrl: retryImageUrl,
                              replyToId: retryReplyId,
                            });
                          }
                        : undefined,
                      isPassthroughImageFailed ? "Failed to send" : undefined,
                    )
                  }
                />
              )}
            </View>
            <Text style={[styles.messageTime, isMe && styles.myMessageTime, { paddingHorizontal: 10, paddingBottom: 6 }]}>
              {formatTime(item.createdAt)}
            </Text>
          </Pressable>
        </View>
      );
    } else {
      // Plain text bubble. When a text send fails, the optimistic bubble
      // stays on screen and flips into a red "Failed to send. Tap for
      // options." row instead of silently disappearing — mirrors the
      // media bubble flow added in task-213.
      const isTextFailed =
        pendingUpload?.kind === "text" && pendingUpload.status === "failed";
      const textFailedColor = isMe ? "#FFD3D0" : "#D62E1F";
      messageBubble = (
        <View style={[styles.messageBubbleWrap, isMe && styles.myMessageWrap]}>
          <Pressable
            style={[styles.messageBubble, isMe ? styles.myMessage : styles.theirMessage]}
            onLongPress={() => handleLongPress(item)}
          >
            {item.replyTo && renderReplyPreview(item.replyTo, isMe)}
            <Text style={[styles.messageText, isMe && styles.myMessageText]}>{item.text}</Text>
            {isTextFailed && (
              <Pressable
                onPress={() =>
                  presentFailedUploadOptions(
                    item.id,
                    item.conversationId,
                    pendingUpload!.errorMessage,
                    () => {
                      // Real retry: snapshot the failed message's payload,
                      // drop the failed temp + pending entry, then re-run
                      // sendMessage so the retry shows up as a fresh
                      // optimistic bubble (with a brand-new tempId). We
                      // pass replyToId explicitly (null when the original
                      // wasn't a reply) so sendMessage's override path
                      // doesn't accidentally inherit the user's currently-
                      // composed `replyingTo` and re-target the retry.
                      const retryText = item.text;
                      const retryReplyId = item.replyToId ?? null;
                      removeTempMessage(item.conversationId, item.id);
                      void sendMessage({
                        text: retryText,
                        replyToId: retryReplyId,
                      });
                    },
                    "Failed to send",
                  )
                }
                hitSlop={6}
                style={fileInlineStyles.failedRow}
                accessibilityRole="button"
                accessibilityLabel={
                  pendingUpload!.errorMessage
                    ? `Failed to send: ${pendingUpload!.errorMessage}. Tap for options.`
                    : "Failed to send. Tap for options."
                }
              >
                <Feather
                  name="alert-circle"
                  size={14}
                  color={textFailedColor}
                />
                <Text
                  style={[
                    fileInlineStyles.failedText,
                    { color: textFailedColor },
                  ]}
                >
                  Failed to send. Tap for options.
                </Text>
              </Pressable>
            )}
            <Text style={[styles.messageTime, isMe && styles.myMessageTime, !isMe && styles.theirMessageMeta]}>
              {formatTime(item.createdAt)}
            </Text>
          </Pressable>
        </View>
      );
    }

    return (
      <>
        {seenTick}
        {messageBubble}
        {dateSeparator}
      </>
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.header, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()} style={styles.backButton}>
          <Feather name="arrow-left" size={22} color={colors.white} />
        </Pressable>
        <View style={styles.headerInfo}>
          <View style={styles.headerNameRow}>
            <Text style={styles.headerName} numberOfLines={1}>
              {otherUserName || "Chat"}
            </Text>
            {otherUserVerified === "1" && (
              <View style={styles.headerVerifiedBadge}>
                <Feather name="check" size={12} color={colors.white} />
              </View>
            )}
          </View>
          {listingTitle && (
            <Pressable
              onPress={() => {
                // Route to the correct subject screen based on which kind
                // of conversation this is. shopProductId takes precedence
                // because it's only ever set on shop-product threads;
                // listingId is set on marketplace-listing threads.
                if (shopProductId) {
                  router.push({ pathname: "/shop-products/[id]", params: { id: shopProductId } });
                } else if (listingId) {
                  router.push({ pathname: "/listing/[id]", params: { id: listingId } });
                }
              }}
            >
              <Text style={styles.headerListing} numberOfLines={1}>
                {listingTitle}
              </Text>
            </Pressable>
          )}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {(canReview || alreadyReviewed) && (
            <Pressable
              style={[styles.rateBtn, alreadyReviewed && styles.rateBtnDone]}
              onPress={() => canReview && setShowRatingModal(true)}
            >
              <Feather name="star" size={14} color={colors.white} />
              <Text style={styles.rateBtnText}>{alreadyReviewed ? "Rated ✓" : "Rate"}</Text>
            </Pressable>
          )}
          <Pressable onPress={() => setShowChatMenu(true)} hitSlop={12} style={{ padding: 4 }} accessibilityLabel="Chat options" accessibilityRole="button">
            <Feather name="more-vertical" size={22} color={colors.white} />
          </Pressable>
        </View>
      </LinearGradient>

      {isOtherTyping && (
        <View style={styles.typingBanner}>
          <Text style={styles.typingBannerText} numberOfLines={1}>
            {otherUserName ? `${otherUserName} is typing` : "typing"}
          </Text>
          <TypingDots color={isDark ? "#F4AB74" : colors.primary} />
        </View>
      )}

      <Modal visible={showChatMenu} transparent animationType="fade" onRequestClose={() => setShowChatMenu(false)}>
        <Pressable style={styles.menuOverlay} onPress={() => setShowChatMenu(false)}>
          <View style={[styles.menuContainer, { top: insets.top + webTopInset + 50 }]}>
            <Pressable style={styles.menuItem} onPress={handleBlockUser}>
              <Feather name="slash" size={18} color="#E53935" />
              <Text style={[styles.menuItemText, { color: "#E53935" }]}>Block User</Text>
            </Pressable>
            <View style={styles.menuDivider} />
            <Pressable style={styles.menuItem} onPress={handleDeleteChat}>
              <Feather name="trash-2" size={18} color="#E53935" />
              <Text style={[styles.menuItemText, { color: "#E53935" }]}>Delete Chat</Text>
            </Pressable>
            <View style={styles.menuDivider} />
            <Pressable style={styles.menuItem} onPress={handleReportUser}>
              <Feather name="flag" size={18} color="#E53935" />
              <Text style={[styles.menuItemText, { color: "#E53935" }]}>Report User</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      <Modal visible={showReportModal} transparent animationType="slide" onRequestClose={() => setShowReportModal(false)}>
        <View style={styles.reportOverlay}>
          <View style={styles.reportContainer}>
            <View style={styles.reportHeader}>
              <Text style={styles.reportTitle}>Report {otherUserName || "User"}</Text>
              <Pressable onPress={() => setShowReportModal(false)} hitSlop={12}>
                <Feather name="x" size={24} color={colors.text} />
              </Pressable>
            </View>
            <ScrollView
              style={{ maxHeight: 420 }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            >
              <Text style={styles.reportSubtitle}>What's the reason for your report?</Text>
              {REPORT_REASONS.map((r) => (
                <Pressable
                  key={r.key}
                  style={[styles.reportOption, reportReason === r.key && styles.reportOptionSelected]}
                  onPress={() => setReportReason(r.key)}
                >
                  <View style={styles.reportRadio}>
                    {reportReason === r.key && <View style={styles.reportRadioInner} />}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.reportOptionLabel}>{r.label}</Text>
                    <Text style={styles.reportOptionDesc}>{r.desc}</Text>
                  </View>
                </Pressable>
              ))}
              {reportReason === "Other" && (
                <View style={styles.reportDescBox}>
                  <TextInput
                    style={styles.reportDescInput}
                    placeholder="Describe the issue..."
                    placeholderTextColor={colors.textMuted}
                    multiline
                    maxLength={4000}
                    value={reportDescription}
                    onChangeText={setReportDescription}
                    textAlignVertical="top"
                  />
                  <Text style={styles.reportCharCount}>{reportDescription.length}/4000</Text>
                </View>
              )}
            </ScrollView>
            <Pressable
              style={[styles.reportSubmitBtn, (!reportReason || (reportReason === "Other" && !reportDescription.trim())) && { opacity: 0.5 }]}
              onPress={submitReport}
              disabled={!reportReason || (reportReason === "Other" && !reportDescription.trim()) || submittingReport}
            >
              {submittingReport ? (
                <ActivityIndicator color={colors.white} size="small" />
              ) : (
                <Text style={styles.reportSubmitText}>Submit Report</Text>
              )}
            </Pressable>
          </View>
        </View>
      </Modal>

      <RatingModal
        visible={showRatingModal}
        onClose={() => setShowRatingModal(false)}
        onSubmitted={() => {
          setShowRatingModal(false);
          if (convId) {
            queryClient.invalidateQueries({
              queryKey: getCheckReviewEligibilityQueryKey(convId),
            });
          }
          Alert.alert("Thank you!", "Your review has been submitted.");
        }}
        conversationId={convId ?? 0}
        sellerName={otherUserName || "the seller"}
      />

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#F49B4D" />
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <FlatList
            ref={flatListRef}
            data={messages}
            keyExtractor={(item) => item.id.toString()}
            renderItem={renderMessage}
            inverted
            contentContainerStyle={styles.messageList}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            onScroll={(e) => {
              const offsetY = e.nativeEvent.contentOffset.y;
              setShowScrollDown(offsetY > 300);
            }}
            scrollEventThrottle={16}
            viewabilityConfig={viewabilityConfig}
            onViewableItemsChanged={onViewableItemsChanged}
            onScrollToIndexFailed={(info) => {
              setTimeout(() => {
                flatListRef.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.5 });
              }, 200);
            }}
            ListEmptyComponent={
              <View style={styles.emptyChat}>
                <Feather name="message-circle" size={36} color={colors.textMuted} />
                <Text style={styles.emptyChatText}>Start the conversation</Text>
              </View>
            }
          />
          {showScrollDown && (
            <Pressable
              style={styles.scrollDownBtn}
              onPress={() => {
                flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
                setShowScrollDown(false);
              }}
            >
              <Feather name="chevron-down" size={20} color="#FFFFFF" />
            </Pressable>
          )}
        </View>
      )}

      {showAttachMenu && (
        <View style={styles.attachMenu}>
          <Pressable style={styles.attachOption} onPress={handleCamera}>
            <View style={[styles.attachIconWrap, { backgroundColor: "rgba(168,85,247,0.15)" }]}>
              <Feather name="camera" size={20} color="#A855F7" />
            </View>
            <Text style={styles.attachLabel}>Camera</Text>
          </Pressable>
          <Pressable style={styles.attachOption} onPress={handlePickImage}>
            <View style={[styles.attachIconWrap, { backgroundColor: "rgba(74,222,128,0.15)" }]}>
              <Feather name="image" size={20} color={colors.primary} />
            </View>
            <Text style={styles.attachLabel}>Gallery</Text>
          </Pressable>
          <Pressable style={styles.attachOption} onPress={handlePickFile}>
            <View style={[styles.attachIconWrap, { backgroundColor: "rgba(96,165,250,0.15)" }]}>
              <Feather name="file" size={20} color="#60A5FA" />
            </View>
            <Text style={styles.attachLabel}>File</Text>
          </Pressable>
          <Pressable style={styles.attachOption} onPress={handleShareLocation}>
            <View style={[styles.attachIconWrap, { backgroundColor: "rgba(251,146,60,0.15)" }]}>
              <Feather name="map-pin" size={20} color="#FB923C" />
            </View>
            <Text style={styles.attachLabel}>Location</Text>
          </Pressable>
        </View>
      )}

      {replyingTo && (
        <View style={styles.replyBar}>
          <View style={styles.replyBarContent}>
            <View style={styles.replyBarLine} />
            <View style={styles.replyBarTextWrap}>
              <Text style={styles.replyBarSender}>
                {getReplyToSenderName(replyingTo.senderId)}
              </Text>
              <Text style={styles.replyBarText} numberOfLines={1}>
                {getReplyPreviewText(replyingTo)}
              </Text>
            </View>
          </View>
          <Pressable onPress={() => setReplyingTo(null)} style={styles.replyBarClose}>
            <Feather name="x" size={18} color={colors.textMuted} />
          </Pressable>
        </View>
      )}

      {sending && (
        <View style={styles.sendingBar}>
          <ActivityIndicator size="small" color="#F49B4D" />
          <Text style={styles.sendingBarText}>Sending...</Text>
        </View>
      )}

      <View style={[styles.inputBar, { paddingBottom: insets.bottom + webBottomInset + 8 }]}>
        <Pressable
          style={styles.attachButton}
          onPress={() => setShowAttachMenu(!showAttachMenu)}
          disabled={sending}
        >
          <Feather name={showAttachMenu ? "x" : "plus"} size={22} color={sending ? colors.textMuted : isDark ? "#1A1F2C" : colors.primary} />
        </Pressable>
        <View style={styles.inputContainer}>
          <TextInput
            ref={inputRef}
            style={styles.input}
            value={newMessage}
            onChangeText={handleInputChange}
            placeholder={sending ? "Sending..." : "Type a message..."}
            placeholderTextColor={colors.textMuted}
            multiline
            editable={!sending}
            onFocus={() => setShowAttachMenu(false)}
            onBlur={stopTypingNow}
          />
        </View>
        <Pressable
          style={[styles.sendButton, (!newMessage.trim() || sending) && styles.sendDisabled]}
          onPress={() => sendMessage()}
          disabled={!newMessage.trim() || sending}
        >
          {sending ? (
            <ActivityIndicator size="small" color={colors.background} />
          ) : (
            <Feather name="send" size={18} color={colors.background} />
          )}
        </Pressable>
      </View>

      <ImageViewer
        visible={!!viewingImage}
        imageUrl={viewingImage || ""}
        onClose={() => setViewingImage(null)}
      />

      <Modal
        visible={!!pendingVideo}
        transparent
        animationType="fade"
        onRequestClose={() => setPendingVideo(null)}
      >
        <View style={styles.confirmOverlay}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>Send this video?</Text>
            <Text style={styles.videoLimitNote}>Max 15 seconds</Text>
            {pendingVideo && (
              <ChatVideoPlayer uri={pendingVideo.uri} style={styles.confirmVideo} />
            )}
            <View style={styles.confirmButtons}>
              <Pressable
                style={styles.confirmCancel}
                onPress={() => setPendingVideo(null)}
              >
                <Text style={styles.confirmCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={styles.confirmSend}
                onPress={confirmSendVideo}
              >
                <Feather name="send" size={16} color={colors.white} />
                <Text style={styles.confirmSendText}>Send</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!pendingImage}
        transparent
        animationType="fade"
        onRequestClose={() => setPendingImage(null)}
      >
        <View style={styles.confirmOverlay}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>Send this photo?</Text>
            {pendingImage && (
              <Image
                source={{ uri: pendingImage.uri }}
                style={styles.confirmImage}
                contentFit="cover"
              />
            )}
            <View style={styles.confirmButtons}>
              <Pressable
                style={styles.confirmCancel}
                onPress={() => setPendingImage(null)}
              >
                <Text style={styles.confirmCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={styles.confirmSend}
                onPress={confirmSendImage}
              >
                <Feather name="send" size={16} color={colors.white} />
                <Text style={styles.confirmSendText}>Send</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const createStyles = (c: ColorPalette, isDark = false) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.background,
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
    gap: 12,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  rateBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    ...(isDark ? {
      backgroundColor: "rgba(58,67,64,0.6)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.15)",
    } : {
      backgroundColor: "rgba(255,255,255,0.2)",
    }),
  },
  rateBtnDone: {
    backgroundColor: isDark ? "rgba(58,67,64,0.4)" : "rgba(255,255,255,0.1)",
    opacity: 0.8,
  },
  rateBtnText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  headerInfo: {
    flex: 1,
    gap: 2,
  },
  headerNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  headerName: {
    fontSize: 17,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
    flexShrink: 1,
  },
  headerVerifiedBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: c.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  headerListing: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: "rgba(255,255,255,0.8)",
    textDecorationLine: "underline",
  },
  messageList: {
    padding: 16,
    gap: 8,
  },
  dateSeparatorWrap: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: 16,
    paddingHorizontal: 8,
  },
  dateSeparatorLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: isDark ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.12)",
  },
  dateSeparatorText: {
    fontSize: 12,
    fontFamily: "Inter_500Medium",
    color: isDark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.4)",
    marginHorizontal: 12,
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
    backgroundColor: isDark ? "#F4AB74" : c.primary,
    borderBottomRightRadius: 4,
  },
  theirMessage: {
    backgroundColor: "#71B4C3",
    borderBottomLeftRadius: 4,
  },
  messageText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.white,
    lineHeight: 22,
  },
  myMessageText: {
    color: c.white,
  },
  messageTime: {
    fontSize: 10,
    fontFamily: "Inter_400Regular",
    color: "#635341",
    marginTop: 4,
    alignSelf: "flex-end",
  },
  myMessageTime: {
    color: "#635341",
  },
  theirMessageMeta: {
    color: "#635341",
  },
  messageImage: {
    width: 200,
    height: 200,
    borderRadius: 14,
  },
  uploadingImageWrap: {
    width: 200,
    height: 200,
    position: "relative",
  },
  uploadingMediaPlaceholder: {
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  videoContainer: {
    position: "relative",
    borderRadius: 12,
    overflow: "hidden",
  },
  messageVideo: {
    width: 230,
    height: 200,
    borderRadius: 12,
  },
  videoOverlayLabel: {
    position: "absolute",
    top: 8,
    left: 8,
    backgroundColor: "rgba(0,0,0,0.5)",
    borderRadius: 10,
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  locationMapContainer: {
    borderRadius: 12,
    overflow: "hidden",
    position: "relative",
    backgroundColor: isDark ? "#2A2F2E" : "#E8E8E8",
  },
  locationMapImage: {
    width: "100%",
    height: "100%",
  },
  locationPinOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  locationPinMarker: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: c.accent,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 3,
    borderColor: c.white,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 6,
    marginBottom: -6,
  },
  locationPinShadow: {
    width: 14,
    height: 5,
    borderRadius: 7,
    backgroundColor: "rgba(0,0,0,0.25)",
    marginTop: 4,
  },
  locationInfoBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  locationInfoText: {
    flex: 1,
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: c.text,
    lineHeight: 17,
  },
  fileMessageRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 4,
  },
  fileIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: "rgba(74,159,160,0.15)",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  fileNameWrap: {
    flex: 1,
  },
  fileNameText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: c.white,
  },
  fileTapText: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    color: "#635341",
    marginTop: 1,
  },
  scrollDownBtn: {
    position: "absolute",
    bottom: 12,
    right: 16,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: c.accent,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  typingBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 6,
    backgroundColor: c.surface,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  typingBannerText: {
    fontSize: 12,
    fontFamily: "Inter_500Medium",
    color: c.textSecondary,
  },
  seenRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-end",
    gap: 4,
    marginTop: 2,
    marginBottom: 4,
    paddingRight: 4,
  },
  seenText: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
    color: c.accent,
    marginLeft: 2,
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
    color: c.textMuted,
  },
  replyPreviewInBubble: {
    borderLeftWidth: 3,
    borderLeftColor: c.accent,
    paddingLeft: 8,
    paddingVertical: 4,
    marginBottom: 6,
    borderRadius: 4,
    backgroundColor: "rgba(0,0,0,0.05)",
  },
  replyPreviewInMyBubble: {
    borderLeftColor: "rgba(255,255,255,0.6)",
    backgroundColor: "rgba(255,255,255,0.15)",
  },
  replyPreviewInTheirBubble: {
    borderLeftColor: c.accent,
    backgroundColor: "rgba(0,0,0,0.05)",
  },
  replyPreviewSender: {
    fontSize: 11,
    fontFamily: "Inter_600SemiBold",
    color: c.accent,
    marginBottom: 1,
  },
  replyPreviewText: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: c.textSecondary,
  },
  replyBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: c.surface,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  replyBarContent: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  replyBarLine: {
    width: 3,
    height: 32,
    borderRadius: 2,
    backgroundColor: c.accent,
  },
  replyBarTextWrap: {
    flex: 1,
    gap: 1,
  },
  replyBarSender: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: c.accent,
  },
  replyBarText: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: c.textSecondary,
  },
  replyBarClose: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  attachMenu: {
    flexDirection: "row",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 24,
    backgroundColor: c.tabBar,
    borderTopWidth: 1,
    borderTopColor: c.border,
    justifyContent: "center",
  },
  attachOption: {
    alignItems: "center",
    gap: 6,
  },
  attachIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  attachLabel: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
    color: c.textSecondary,
  },
  sendingBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: c.accentMuted,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  sendingBarText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: c.accent,
  },
  inputBar: {
    flexDirection: "row",
    padding: 12,
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: isDark ? "#242928" : c.tabBar,
    alignItems: "flex-end",
  },
  attachButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: isDark ? "#F4AB74" : c.surface,
  },
  inputContainer: {
    flex: 1,
    backgroundColor: isDark ? "#1A1F1E" : c.surface,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: c.border,
    maxHeight: 120,
  },
  input: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.text,
  },
  sendButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: isDark ? "#F4AB74" : c.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  sendDisabled: {
    opacity: 0.5,
  },
  confirmOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
  },
  confirmCard: {
    backgroundColor: c.background,
    borderRadius: 20,
    padding: 20,
    width: "100%",
    maxWidth: 340,
    alignItems: "center",
    gap: 16,
  },
  confirmTitle: {
    fontSize: 18,
    fontFamily: "Inter_600SemiBold",
    color: c.text,
  },
  confirmImage: {
    width: "100%",
    height: 240,
    borderRadius: 14,
  },
  confirmVideo: {
    width: "100%",
    height: 240,
    borderRadius: 14,
    backgroundColor: "#000",
  },
  videoLimitNote: {
    fontSize: 12,
    color: c.textMuted,
    marginTop: -4,
    marginBottom: 4,
  },
  confirmButtons: {
    flexDirection: "row",
    gap: 12,
    width: "100%",
  },
  confirmCancel: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
    alignItems: "center",
  },
  confirmCancelText: {
    fontSize: 15,
    fontFamily: "Inter_500Medium",
    color: c.textSecondary,
  },
  confirmSend: {
    flex: 1,
    flexDirection: "row",
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: c.accent,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  confirmSendText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  menuOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.3)",
  },
  menuContainer: {
    position: "absolute",
    right: 12,
    backgroundColor: c.background,
    borderRadius: 14,
    paddingVertical: 4,
    minWidth: 180,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  menuItemText: {
    fontSize: 15,
    fontFamily: "Inter_500Medium",
  },
  menuDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.border,
    marginHorizontal: 16,
  },
  reportOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  reportContainer: {
    backgroundColor: c.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 34,
    maxHeight: "85%",
  },
  reportHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  reportTitle: {
    fontSize: 20,
    fontFamily: "Inter_700Bold",
    color: c.text,
  },
  reportSubtitle: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.textSecondary,
    marginBottom: 16,
  },
  reportOption: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 4,
    borderRadius: 12,
  },
  reportOptionSelected: {
    backgroundColor: isDark ? "rgba(74,159,160,0.12)" : "rgba(74,159,160,0.08)",
  },
  reportRadio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: c.accent,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  reportRadioInner: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: c.accent,
  },
  reportOptionLabel: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: c.text,
  },
  reportOptionDesc: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    marginTop: 2,
  },
  reportDescBox: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    padding: 12,
    backgroundColor: isDark ? "#1A1F1E" : c.surface,
  },
  reportDescInput: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.text,
    minHeight: 100,
  },
  reportCharCount: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    textAlign: "right",
    marginTop: 4,
  },
  reportSubmitBtn: {
    backgroundColor: "#E53935",
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 20,
  },
  reportSubmitText: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: "#fff",
  },
});
