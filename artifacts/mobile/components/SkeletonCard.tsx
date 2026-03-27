import React, { useEffect, useRef } from "react";
import { StyleSheet, View, Animated } from "react-native";
import Colors from "@/constants/colors";

function SkeletonBox({ width, height, borderRadius = 4, style }: { width: number | string; height: number; borderRadius?: number; style?: any }) {
  const opacity = useRef(new Animated.Value(0.3)).current;

  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.7, duration: 800, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.3, duration: 800, useNativeDriver: true }),
      ])
    );
    anim.start();
    return () => anim.stop();
  }, [opacity]);

  return (
    <Animated.View
      style={[
        { width: width as any, height, borderRadius, backgroundColor: "#E0E0E0", opacity },
        style,
      ]}
    />
  );
}

export function SkeletonCard() {
  return (
    <View style={styles.card}>
      <SkeletonBox width="100%" height={130} borderRadius={0} />
      <View style={styles.info}>
        <SkeletonBox width="85%" height={14} borderRadius={4} />
        <SkeletonBox width="50%" height={16} borderRadius={4} style={{ marginTop: 6 }} />
        <View style={styles.metaRow}>
          <SkeletonBox width="40%" height={12} borderRadius={4} />
          <SkeletonBox width="20%" height={12} borderRadius={4} />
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
    backgroundColor: Colors.dark.card,
    borderRadius: 12,
    overflow: "hidden",
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#E8E8E8",
  },
  info: {
    padding: 10,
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
    padding: 16,
  },
  gridItem: {
    width: "47%",
    flexGrow: 1,
  },
});
