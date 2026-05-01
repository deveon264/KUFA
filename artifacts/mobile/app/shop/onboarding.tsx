import React from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { LAUNCH_FREE_SHOP_LIMIT } from "@workspace/api-zod";

type Perk = {
  icon: keyof typeof Feather.glyphMap;
  title: string;
  body: string;
};

const PERKS: Perk[] = [
  {
    icon: "shopping-bag",
    title: "Your own storefront",
    body: "Group all your listings under a branded shop page buyers can browse and follow.",
  },
  {
    icon: "trending-up",
    title: "More reach",
    body: "Shop products surface in dedicated discovery feeds and category pages.",
  },
  {
    icon: "gift",
    title: "Free during launch",
    body: `The first ${LAUNCH_FREE_SHOP_LIMIT} approved shops get our launch-free window — no fees while we grow together.`,
  },
];

export default function ShopOnboardingScreen() {
  const colors = useColors();
  const styles = createStyles(colors);
  const insets = useSafeAreaInsets();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.headerBar, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Feather name="arrow-left" size={24} color={colors.white} />
        </Pressable>
        <Text style={styles.headerTitle}>Open a Shop</Text>
        <View style={{ width: 24 }} />
      </LinearGradient>

      <ScrollView
        contentContainerStyle={{
          padding: 20,
          paddingBottom: insets.bottom + webBottomInset + 32,
        }}
      >
        <Text style={styles.heroTitle}>Sell more with your own shop</Text>
        <Text style={styles.heroBody}>
          Shops let you go beyond a single listing. Stock multiple products,
          show off your brand, and build a returning audience on KUFA.
        </Text>

        <View style={styles.perks}>
          {PERKS.map((perk) => (
            <View key={perk.title} style={styles.perkRow}>
              <LinearGradient
                colors={colors.gradient}
                style={styles.perkIconWrap}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
              >
                <Feather name={perk.icon} size={20} color={colors.white} />
              </LinearGradient>
              <View style={{ flex: 1 }}>
                <Text style={styles.perkTitle}>{perk.title}</Text>
                <Text style={styles.perkBody}>{perk.body}</Text>
              </View>
            </View>
          ))}
        </View>

        <View style={styles.howRow}>
          <Feather name="info" size={16} color={colors.textMuted} />
          <Text style={styles.howText}>
            Applications are reviewed by our team — usually within a day or two.
            We'll let you know as soon as your shop is approved.
          </Text>
        </View>

        <Pressable
          style={styles.primaryBtn}
          onPress={() => router.push("/shop/apply")}
        >
          <Text style={styles.primaryBtnText}>Start application</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    headerBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 14,
    },
    headerTitle: { color: c.white, fontSize: 18, fontFamily: "Inter_600SemiBold" },
    heroTitle: {
      color: c.text,
      fontFamily: "Inter_700Bold",
      fontSize: 26,
      marginBottom: 8,
    },
    heroBody: { color: c.textMuted, fontFamily: "Inter_400Regular", fontSize: 15, lineHeight: 22 },
    perks: { marginTop: 24, gap: 16 },
    perkRow: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
    perkIconWrap: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
    },
    perkTitle: { color: c.text, fontFamily: "Inter_600SemiBold", fontSize: 15 },
    perkBody: {
      color: c.textMuted,
      fontFamily: "Inter_400Regular",
      fontSize: 13,
      marginTop: 2,
      lineHeight: 18,
    },
    howRow: {
      flexDirection: "row",
      gap: 8,
      alignItems: "flex-start",
      marginTop: 24,
      padding: 12,
      backgroundColor: c.surface,
      borderRadius: 10,
    },
    howText: {
      flex: 1,
      color: c.textMuted,
      fontFamily: "Inter_400Regular",
      fontSize: 12,
      lineHeight: 18,
    },
    primaryBtn: {
      marginTop: 24,
      backgroundColor: c.primary,
      paddingVertical: 14,
      borderRadius: 12,
      alignItems: "center",
    },
    primaryBtnText: {
      color: c.white,
      fontFamily: "Inter_600SemiBold",
      fontSize: 16,
    },
  });
