import React, { useEffect, useRef, useMemo } from "react";
import { StyleSheet, View, Animated, Platform } from "react-native";
import { useColors } from "@/context/ThemeContext";
import { useResponsiveColumns } from "@/hooks/useResponsiveColumns";
import type { ColorPalette } from "@/constants/colors";

function SkeletonBox({ width, height, borderRadius = 6, style, skeletonColor }: { width: number | string; height: number; borderRadius?: number; style?: any; skeletonColor: string }) {
  const opacity = useRef(new Animated.Value(0.3)).current;

  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.6, duration: 900, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.3, duration: 900, useNativeDriver: true }),
      ])
    );
    anim.start();
    return () => anim.stop();
  }, [opacity]);

  return (
    <Animated.View
      style={[
        { width: width as any, height, borderRadius, backgroundColor: skeletonColor, opacity },
        style,
      ]}
    />
  );
}

export function SkeletonCard() {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const skeletonColor = colors.border;

  return (
    <View style={styles.card}>
      <SkeletonBox width="100%" height={120} borderRadius={0} skeletonColor={skeletonColor} />
      <View style={styles.info}>
        <SkeletonBox width="80%" height={12} skeletonColor={skeletonColor} />
        <SkeletonBox width="45%" height={14} style={{ marginTop: 6 }} skeletonColor={skeletonColor} />
        <View style={styles.metaRow}>
          <SkeletonBox width="35%" height={10} skeletonColor={skeletonColor} />
          <SkeletonBox width="18%" height={10} skeletonColor={skeletonColor} />
        </View>
      </View>
    </View>
  );
}

export function SkeletonGrid({ count = 4 }: { count?: number }) {
  const numColumns = useResponsiveColumns();
  const rows = Math.ceil(count / numColumns);

  return (
    <View>
      {Array.from({ length: rows }).map((_, rowIdx) => (
        <View key={rowIdx} style={staticStyles.row}>
          {Array.from({ length: numColumns }).map((_, colIdx) => {
            const itemIdx = rowIdx * numColumns + colIdx;
            return (
              <View key={colIdx} style={staticStyles.gridItem}>
                {itemIdx < count ? <SkeletonCard /> : null}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    card: {
      flex: 1,
      backgroundColor: c.card,
      borderRadius: 16,
      overflow: "hidden",
      marginBottom: 12,
      ...(Platform.OS === "web"
        ? { boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }
        : {
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.06,
            shadowRadius: 12,
            elevation: 2,
          }),
    },
    info: {
      padding: 12,
      gap: 4,
    },
    metaRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      marginTop: 8,
    },
  });

const staticStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    paddingHorizontal: 12,
    gap: 12,
  },
  gridItem: {
    flex: 1,
  },
});
