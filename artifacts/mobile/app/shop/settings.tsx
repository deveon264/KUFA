import React, { useMemo } from "react";
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ColorPalette } from "@/constants/colors";
import { useColors } from "@/context/ThemeContext";
import { useShop } from "@/context/ShopContext";

/**
 * Shop settings screen — Task #257.
 *
 * Deliberately minimal: payouts are out-of-scope (KUFA doesn't process
 * in-app payments yet, the user explicitly excluded that), so this
 * surfaces only honest controls — push/notification preferences
 * (managed at the account level), an admin-only "Apply for another
 * shop" entry point, a read-only shop info block, and a help link.
 */
export default function ShopSettingsScreen() {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { shop } = useShop();

  const isAdmin = shop?.ownerIsAdmin === true;
  const created = shop?.createdAt
    ? new Date(shop.createdAt).toLocaleDateString()
    : "—";

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Feather name="arrow-left" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.headerTitle}>Shop settings</Text>
        <View style={{ width: 22 }} />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.body,
          { paddingBottom: insets.bottom + 32 },
        ]}
      >
        <Text style={styles.sectionLabel}>Manage</Text>
        <SettingsRow
          icon="edit-2"
          title="Edit shop"
          subtitle="Bio, branding, vendor details"
          onPress={() => router.push("/shop/edit")}
          colors={colors}
          styles={styles}
        />
        <SettingsRow
          icon="bell"
          title="Notifications"
          subtitle="Push and email preferences"
          onPress={() => router.push("/notification-preferences")}
          colors={colors}
          styles={styles}
        />

        {isAdmin ? (
          <>
            <Text style={styles.sectionLabel}>Admin</Text>
            <SettingsRow
              icon="plus-circle"
              title="Apply for another shop"
              subtitle="Open a fresh application"
              onPress={() => router.push("/shop/apply?fresh=1")}
              colors={colors}
              styles={styles}
              accent
            />
          </>
        ) : null}

        <Text style={styles.sectionLabel}>Shop info</Text>
        <View style={styles.infoCard}>
          <InfoRow label="Shop ID" value={shop ? String(shop.id) : "—"} />
          {shop?.slug ? <InfoRow label="Slug" value={shop.slug} /> : null}
          <InfoRow label="Status" value={shop?.status ?? "—"} />
          <InfoRow label="Created" value={created} last />
        </View>

        <Text style={styles.sectionLabel}>Help</Text>
        <SettingsRow
          icon="help-circle"
          title="Contact support"
          subtitle="Name or city change, billing, anything else"
          onPress={() => Linking.openURL("mailto:support@kufa.app")}
          colors={colors}
          styles={styles}
        />
      </ScrollView>
    </View>
  );
}

interface SettingsRowProps {
  icon: React.ComponentProps<typeof Feather>["name"];
  title: string;
  subtitle?: string;
  onPress: () => void;
  accent?: boolean;
  colors: ColorPalette;
  styles: ReturnType<typeof createStyles>;
}

function SettingsRow({
  icon,
  title,
  subtitle,
  onPress,
  accent,
  colors,
  styles,
}: SettingsRowProps) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
    >
      <View style={[styles.rowIcon, accent && { backgroundColor: colors.accent }]}>
        <Feather
          name={icon}
          size={18}
          color={accent ? colors.white : colors.text}
        />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{title}</Text>
        {subtitle ? <Text style={styles.rowSubtitle}>{subtitle}</Text> : null}
      </View>
      <Feather name="chevron-right" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

function InfoRow({
  label,
  value,
  last,
}: {
  label: string;
  value: string;
  last?: boolean;
}) {
  const colors = useColors();
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        paddingHorizontal: 12,
        paddingVertical: 12,
        borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth,
        borderBottomColor: colors.border,
      }}
    >
      <Text
        style={{
          fontSize: 13,
          color: colors.textMuted,
          fontFamily: "Inter_400Regular",
        }}
      >
        {label}
      </Text>
      <Text
        style={{
          fontSize: 13,
          color: colors.text,
          fontFamily: "Inter_400Regular",
        }}
      >
        {value}
      </Text>
    </View>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
      backgroundColor: c.background,
    },
    headerTitle: {
      fontSize: 17,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    body: {
      paddingHorizontal: 16,
      paddingTop: 16,
    },
    sectionLabel: {
      fontSize: 13,
      fontFamily: "Inter_700Bold",
      color: c.textSecondary,
      textTransform: "uppercase",
      letterSpacing: 0.6,
      marginTop: 16,
      marginBottom: 10,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 12,
      paddingVertical: 12,
      marginBottom: 8,
      gap: 12,
    },
    rowIcon: {
      width: 36,
      height: 36,
      borderRadius: 10,
      backgroundColor: c.background,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: "center",
      justifyContent: "center",
    },
    rowTitle: {
      fontSize: 15,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    rowSubtitle: {
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      marginTop: 2,
    },
    infoCard: {
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      overflow: "hidden",
    },
  });
