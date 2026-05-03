import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGetMyShopInsights } from "@workspace/api-client-react";

import type { ColorPalette } from "@/constants/colors";
import { useColors } from "@/context/ThemeContext";

/**
 * Shop insights screen — Task #257.
 *
 * Renders the GET /shops/me/insights payload as three blocks: inventory
 * counts, conversation stats, and a top-products leaderboard. The
 * endpoint is computed live (no cache layer) so a pull-to-refresh just
 * re-issues the query.
 */
export default function ShopInsightsScreen() {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [refreshing, setRefreshing] = useState(false);

  const insightsQuery = useGetMyShopInsights({
    query: { staleTime: 30_000 },
  });

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await insightsQuery.refetch();
    } finally {
      setRefreshing(false);
    }
  }, [insightsQuery]);

  const data = insightsQuery.data;
  const isLoading = insightsQuery.isLoading;
  const isError = insightsQuery.isError && !data;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Feather name="arrow-left" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.headerTitle}>Insights</Text>
        <View style={{ width: 22 }} />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.body,
          { paddingBottom: insets.bottom + 32 },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
          />
        }
      >
        {isLoading && !data ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
          </View>
        ) : isError ? (
          <View style={styles.center}>
            <Feather name="alert-circle" size={28} color={colors.textMuted} />
            <Text style={styles.emptyText}>
              Couldn't load insights. Pull to retry.
            </Text>
          </View>
        ) : data ? (
          <>
            <Text style={styles.sectionLabel}>Inventory</Text>
            <View style={styles.grid}>
              <StatTile
                icon="package"
                label="Total"
                value={data.productCounts.total}
                colors={colors}
                styles={styles}
              />
              <StatTile
                icon="check-circle"
                label="Active"
                value={data.productCounts.active}
                colors={colors}
                styles={styles}
              />
              <StatTile
                icon="edit-3"
                label="Drafts"
                value={data.productCounts.draft}
                colors={colors}
                styles={styles}
              />
              <StatTile
                icon="pause-circle"
                label="Paused"
                value={data.productCounts.paused}
                colors={colors}
                styles={styles}
              />
              <StatTile
                icon="x-circle"
                label="Sold out"
                value={data.productCounts.soldOut}
                colors={colors}
                styles={styles}
              />
            </View>

            <Text style={styles.sectionLabel}>Conversations</Text>
            <View style={styles.grid}>
              <StatTile
                icon="message-circle"
                label="Total chats"
                value={data.conversations.total}
                colors={colors}
                styles={styles}
              />
              <StatTile
                icon="users"
                label="Unique buyers"
                value={data.conversations.uniqueBuyers}
                colors={colors}
                styles={styles}
              />
              <StatTile
                icon="inbox"
                label="Messages in"
                value={data.conversations.totalMessagesReceived}
                colors={colors}
                styles={styles}
              />
            </View>

            <Text style={styles.sectionLabel}>Top products</Text>
            {data.topProducts.length === 0 ? (
              <View style={styles.emptyCard}>
                <Feather
                  name="message-square"
                  size={22}
                  color={colors.textMuted}
                />
                <Text style={styles.emptyText}>
                  No buyer messages yet. When shoppers chat about a
                  product it will rank here.
                </Text>
              </View>
            ) : (
              <View style={styles.list}>
                {data.topProducts.map((p, idx) => (
                  <View key={p.id} style={styles.row}>
                    <View style={styles.rank}>
                      <Text style={styles.rankText}>{idx + 1}</Text>
                    </View>
                    <Text
                      style={styles.rowTitle}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                    >
                      {p.title}
                    </Text>
                    <View style={styles.badge}>
                      <Feather
                        name="message-circle"
                        size={12}
                        color={colors.text}
                      />
                      <Text style={styles.badgeText}>{p.messageCount}</Text>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

interface StatTileProps {
  icon: React.ComponentProps<typeof Feather>["name"];
  label: string;
  value: number;
  colors: ColorPalette;
  styles: ReturnType<typeof createStyles>;
}

function StatTile({ icon, label, value, colors, styles }: StatTileProps) {
  return (
    <View style={styles.tile}>
      <Feather name={icon} size={16} color={colors.textSecondary} />
      <Text style={styles.tileValue}>{value}</Text>
      <Text style={styles.tileLabel}>{label}</Text>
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
    center: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 48,
      gap: 8,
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
    grid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
    },
    tile: {
      flexBasis: "30%",
      flexGrow: 1,
      minWidth: 100,
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 12,
      paddingVertical: 12,
      gap: 4,
    },
    tileValue: {
      fontSize: 22,
      fontFamily: "Inter_700Bold",
      color: c.text,
      marginTop: 2,
    },
    tileLabel: {
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
    },
    list: {
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 12,
      paddingVertical: 12,
      gap: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    rank: {
      width: 24,
      height: 24,
      borderRadius: 12,
      backgroundColor: c.background,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: "center",
      justifyContent: "center",
    },
    rankText: {
      fontSize: 12,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    rowTitle: {
      flex: 1,
      fontSize: 14,
      fontFamily: "Inter_400Regular",
      color: c.text,
    },
    badge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: c.background,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderWidth: 1,
      borderColor: c.border,
    },
    badgeText: {
      fontSize: 12,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    emptyCard: {
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      padding: 16,
      alignItems: "center",
      gap: 8,
    },
    emptyText: {
      fontSize: 13,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      textAlign: "center",
    },
  });
