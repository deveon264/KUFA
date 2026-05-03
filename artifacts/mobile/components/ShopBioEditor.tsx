import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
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
import {
  ApiError,
  useUpdateMyShop,
  type ErrorResponse,
  type Shop,
} from "@workspace/api-client-react";

export const SHOP_BIO_MAX = 1000;

interface ShopBioEditorProps {
  visible: boolean;
  initialBio: string | null | undefined;
  onClose: () => void;
  onSaved: (newBio: string | null) => void;
}

function extractServerMessage(err: unknown): {
  status?: number;
  message?: string;
} {
  if (err instanceof ApiError) {
    const data = err.data as ErrorResponse | null;
    return {
      status: err.status,
      message: typeof data?.error === "string" ? data.error : undefined,
    };
  }
  return {};
}

export function ShopBioEditor({
  visible,
  initialBio,
  onClose,
  onSaved,
}: ShopBioEditorProps) {
  const colors = useColors();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  const [value, setValue] = useState(initialBio ?? "");
  const updateMutation = useUpdateMyShop();
  const loading = updateMutation.isPending;

  useEffect(() => {
    if (visible) setValue(initialBio ?? "");
  }, [visible, initialBio]);

  const handleSave = async () => {
    const trimmed = value.trim();
    const nextBio: string | null = trimmed.length === 0 ? null : trimmed;
    try {
      const updated: Shop = await updateMutation.mutateAsync({
        data: { bio: nextBio },
      });
      onSaved(updated.bio ?? nextBio);
    } catch (err) {
      const { status, message: serverMessage } = extractServerMessage(err);
      let message: string;
      if (status === 403) {
        message = "Bio can't be edited right now.";
      } else if (serverMessage) {
        message = serverMessage;
      } else {
        message = "Couldn't save bio, try again.";
      }
      Alert.alert("Couldn't save bio", message);
    }
  };

  const counter = `${value.length} / ${SHOP_BIO_MAX}`;
  const overLimit = value.length > SHOP_BIO_MAX;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.overlay}
      >
        <Pressable
          style={styles.backdrop}
          onPress={onClose}
          accessibilityLabel="Close bio editor"
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />

          <View style={styles.header}>
            <Text style={styles.title}>Edit shop bio</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Feather name="x" size={22} color={colors.text} />
            </Pressable>
          </View>

          <Text style={styles.subtitle}>
            Tell shoppers what your shop sells and what makes it special.
          </Text>

          <TextInput
            style={styles.input}
            value={value}
            onChangeText={setValue}
            placeholder="e.g. Home-cooked Namibian meals, ready in 20 minutes."
            placeholderTextColor={colors.textMuted}
            multiline
            textAlignVertical="top"
            maxLength={SHOP_BIO_MAX}
            accessibilityLabel="Shop bio"
            editable={!loading}
          />
          <Text style={[styles.counter, overLimit && styles.counterOver]}>
            {counter}
          </Text>

          <View style={styles.actions}>
            <Pressable
              style={[styles.btn, styles.btnGhost]}
              onPress={onClose}
              disabled={loading}
            >
              <Text style={[styles.btnText, { color: colors.text }]}>
                Cancel
              </Text>
            </Pressable>
            <Pressable
              style={[
                styles.btn,
                styles.btnPrimary,
                (loading || overLimit) && styles.btnDisabled,
              ]}
              onPress={handleSave}
              disabled={loading || overLimit}
              accessibilityLabel="Save shop bio"
            >
              {loading ? (
                <ActivityIndicator color={colors.white} size="small" />
              ) : (
                <Text style={[styles.btnText, { color: colors.white }]}>
                  Save
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "flex-end",
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0,0,0,0.4)",
    },
    sheet: {
      backgroundColor: c.background,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 24,
      paddingBottom: 40,
      paddingTop: 12,
    },
    handle: {
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: c.border,
      alignSelf: "center",
      marginBottom: 20,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 8,
    },
    title: {
      fontSize: 18,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    subtitle: {
      fontSize: 14,
      fontFamily: "Inter_400Regular",
      color: c.textSecondary,
      marginBottom: 16,
    },
    input: {
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      padding: 12,
      fontSize: 14,
      fontFamily: "Inter_400Regular",
      color: c.text,
      minHeight: 140,
    },
    counter: {
      fontSize: 11,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      textAlign: "right",
      marginTop: 6,
    },
    counterOver: {
      color: "#D9534F",
    },
    actions: {
      flexDirection: "row",
      gap: 12,
      marginTop: 20,
    },
    btn: {
      flex: 1,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    btnGhost: {
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
    },
    btnPrimary: {
      backgroundColor: c.accent,
    },
    btnDisabled: {
      opacity: 0.5,
    },
    btnText: {
      fontSize: 15,
      fontFamily: "Inter_700Bold",
    },
  });
