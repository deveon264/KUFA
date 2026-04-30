import React from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  ActivityIndicator,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";

interface Props {
  visible: boolean;
  busy?: boolean;
  onEnable: () => void;
  onDismiss: () => void;
}

export function NotificationPermissionExplainer({
  visible,
  busy,
  onEnable,
  onDismiss,
}: Props) {
  const colors = useColors();
  const styles = React.useMemo(() => createStyles(colors), [colors]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onDismiss}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <LinearGradient
            colors={colors.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.iconWrap}
          >
            <Feather name="bell" size={30} color={colors.white} />
          </LinearGradient>

          <Text style={styles.title}>Stay in the loop</Text>
          <Text style={styles.subtitle}>
            Get notified the moment something happens that needs your attention.
          </Text>

          <View style={styles.bullets}>
            <Bullet
              styles={styles}
              colors={colors}
              icon="message-circle"
              text="When a buyer messages you about your listing"
            />
            <Bullet
              styles={styles}
              colors={colors}
              icon="check-circle"
              text="When a seller replies to your offer"
            />
            <Bullet
              styles={styles}
              colors={colors}
              icon="star"
              text="When you receive a new rating or review"
            />
          </View>

          <Text style={styles.note}>
            We&apos;ll only send notifications for things you actually want to know
            about. You can change this anytime in Settings.
          </Text>

          <Pressable
            style={({ pressed }) => [
              styles.primaryBtn,
              busy && styles.btnDisabled,
              pressed && !busy && styles.btnPressed,
            ]}
            onPress={onEnable}
            disabled={busy}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.white} />
            ) : (
              <Text style={styles.primaryBtnText}>Turn on notifications</Text>
            )}
          </Pressable>

          <Pressable
            style={styles.secondaryBtn}
            onPress={onDismiss}
            disabled={busy}
          >
            <Text style={styles.secondaryBtnText}>Not now</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function Bullet({
  styles,
  colors,
  icon,
  text,
}: {
  styles: ReturnType<typeof createStyles>;
  colors: ColorPalette;
  icon: keyof typeof Feather.glyphMap;
  text: string;
}) {
  return (
    <View style={styles.bulletRow}>
      <View style={styles.bulletIcon}>
        <Feather name={icon} size={16} color={colors.accent} />
      </View>
      <Text style={styles.bulletText}>{text}</Text>
    </View>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.55)",
      justifyContent: "center",
      alignItems: "center",
      padding: 24,
    },
    card: {
      backgroundColor: c.background,
      borderRadius: 24,
      padding: 24,
      width: "100%",
      maxWidth: 420,
      alignItems: "stretch",
    },
    iconWrap: {
      alignSelf: "center",
      width: 64,
      height: 64,
      borderRadius: 32,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 16,
    },
    title: {
      fontSize: 22,
      fontFamily: "Inter_700Bold",
      color: c.text,
      textAlign: "center",
      marginBottom: 8,
    },
    subtitle: {
      fontSize: 14,
      fontFamily: "Inter_400Regular",
      color: c.textSecondary,
      textAlign: "center",
      lineHeight: 20,
      marginBottom: 18,
    },
    bullets: {
      gap: 12,
      marginBottom: 16,
    },
    bulletRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    bulletIcon: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: c.accentMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    bulletText: {
      flex: 1,
      fontSize: 14,
      fontFamily: "Inter_400Regular",
      color: c.text,
      lineHeight: 19,
    },
    note: {
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      textAlign: "center",
      lineHeight: 17,
      marginBottom: 18,
    },
    primaryBtn: {
      backgroundColor: c.accent,
      paddingVertical: 14,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      minHeight: 50,
    },
    primaryBtnText: {
      color: c.white,
      fontSize: 15,
      fontFamily: "Inter_600SemiBold",
    },
    secondaryBtn: {
      paddingVertical: 14,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 4,
    },
    secondaryBtnText: {
      color: c.textMuted,
      fontSize: 14,
      fontFamily: "Inter_500Medium",
    },
    btnDisabled: {
      opacity: 0.7,
    },
    btnPressed: {
      opacity: 0.85,
    },
  });
