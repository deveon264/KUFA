import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";

import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";

const MIN_REASON_LENGTH = 1;
const MAX_REASON_LENGTH = 1000;

interface RejectShopModalProps {
  visible: boolean;
  shopName: string;
  submitting: boolean;
  onCancel: () => void;
  onSubmit: (reason: string) => void;
}

/**
 * Bottom-sheet modal that captures the rejection reason for an admin
 * shop rejection (Task #239). The reason is required by the server
 * (`POST /admin/shops/:id/reject` 400s on empty / whitespace-only
 * input and on >1000 chars), so we mirror those rules here to fail
 * fast and keep the submit button disabled until the input is valid.
 *
 * Why a separate component:
 *  - keeps the detail screen's render small and easy to reason about
 *  - lets us cleanly reset the textarea to "" every time the modal
 *    re-opens (instead of leaking the previous shop's draft reason)
 */
export default function RejectShopModal({
  visible,
  shopName,
  submitting,
  onCancel,
  onSubmit,
}: RejectShopModalProps) {
  const colors = useColors();
  const styles = createStyles(colors);
  const [reason, setReason] = useState("");

  // Reset on every open so a previous draft doesn't bleed across
  // sessions when an admin opens, cancels, then opens for a different
  // shop.
  useEffect(() => {
    if (visible) setReason("");
  }, [visible]);

  const trimmed = reason.trim();
  const valid =
    trimmed.length >= MIN_REASON_LENGTH && reason.length <= MAX_REASON_LENGTH;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onCancel}
    >
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropPress} onPress={onCancel} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.headerRow}>
            <Text style={styles.title}>Reject shop</Text>
            <Pressable
              onPress={onCancel}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <Feather name="x" size={20} color={colors.textMuted} />
            </Pressable>
          </View>
          <Text style={styles.subtitle} numberOfLines={2}>
            Tell {shopName} why their application is being rejected. They'll
            see this reason on their shop status screen.
          </Text>

          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder="e.g. TIN certificate is illegible. Please re-upload a clear copy."
            placeholderTextColor={colors.textMuted}
            multiline
            numberOfLines={5}
            style={styles.input}
            maxLength={MAX_REASON_LENGTH}
            textAlignVertical="top"
            editable={!submitting}
            accessibilityLabel="Rejection reason"
          />
          <Text style={styles.counter}>
            {reason.length}/{MAX_REASON_LENGTH}
          </Text>

          <View style={styles.actions}>
            <Pressable
              onPress={onCancel}
              style={[styles.btn, styles.btnSecondary]}
              disabled={submitting}
              accessibilityRole="button"
            >
              <Text style={styles.btnSecondaryText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => valid && !submitting && onSubmit(trimmed)}
              style={[
                styles.btn,
                styles.btnDanger,
                (!valid || submitting) && styles.btnDisabled,
              ]}
              disabled={!valid || submitting}
              accessibilityRole="button"
              accessibilityLabel="Submit rejection"
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.btnDangerText}>Reject shop</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(15, 23, 42, 0.55)",
    },
    backdropPress: {
      ...StyleSheet.absoluteFillObject,
    },
    sheet: {
      backgroundColor: c.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: Platform.OS === "ios" ? 36 : 24,
      gap: 12,
    },
    handle: {
      alignSelf: "center",
      width: 44,
      height: 4,
      borderRadius: 2,
      backgroundColor: c.border,
      marginBottom: 8,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    title: {
      fontSize: 18,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    subtitle: {
      fontSize: 13,
      fontFamily: "Inter_400Regular",
      color: c.textSecondary,
      lineHeight: 18,
    },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.background,
      borderRadius: 12,
      padding: 12,
      fontSize: 14,
      color: c.text,
      minHeight: 110,
      fontFamily: "Inter_400Regular",
    },
    counter: {
      alignSelf: "flex-end",
      fontSize: 11,
      color: c.textMuted,
      fontFamily: "Inter_400Regular",
    },
    actions: {
      flexDirection: "row",
      gap: 12,
      marginTop: 4,
    },
    btn: {
      flex: 1,
      paddingVertical: 13,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    btnSecondary: {
      backgroundColor: c.surfaceLight,
    },
    btnSecondaryText: {
      fontSize: 14,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
    },
    btnDanger: {
      backgroundColor: c.error,
    },
    btnDangerText: {
      fontSize: 14,
      fontFamily: "Inter_600SemiBold",
      color: "#FFFFFF",
    },
    btnDisabled: {
      opacity: 0.5,
    },
  });
