import React, { useEffect, useRef } from "react";
import { StyleSheet, View, Animated, Platform } from "react-native";
import Colors from "@/constants/colors";

function SkeletonBox({ width, height, borderRadius = 6, style }: { width: number | string; height: number; borderRadius?: number; style?: any }) {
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
        { width: width as any, height, borderRadius, backgroundColor: "#E8E8E8", opacity },
        style,
      ]}
    />
  );
}

export function SkeletonCard() {
  return (
    <View style={styles.card}>
      <SkeletonBox width="100%" height={120} borderRadius={0} />
      <View style={styles.info}>
        <SkeletonBox width="80%" height={12} />
        <SkeletonBox width="45%" height={14} style={{ marginTop: 6 }} />
        <View style={styles.metaRow}>
          <SkeletonBox width="35%" height={10} />
          <SkeletonBox width="18%" height={10} />
        </View>
      </View>
    </View>
  );
}

export function SkeletonGrid({ count = 4 }: { count?: number }) {
  return (
    <View style={styles.grid}>
      {Array.from({ length: count }).map((_, i) => (
        <View key={i} style={styles.gridItem}>
          <SkeletonCard />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: Colors.dark.white,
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
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    padding: 12,
  },
  gridItem: {
    width: "47%",
    flexGrow: 1,
  },
});
