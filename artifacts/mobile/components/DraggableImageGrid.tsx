import React, { useCallback, useRef } from "react";
import { View, StyleSheet, Pressable, Text, LayoutChangeEvent } from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import {
  GestureDetector,
  Gesture,
} from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withRepeat,
  withSequence,
  withTiming,
  runOnJS,
  cancelAnimation,
} from "react-native-reanimated";
import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";

const ITEM_SIZE = 100;
const GAP = 10;
const SLOT_SIZE = ITEM_SIZE + GAP;

interface DisplayImage {
  uri: string;
  type: "existing" | "new";
}

interface Props {
  images: DisplayImage[];
  onReorder: (from: number, to: number) => void;
  onRemove: (index: number, type: "existing" | "new") => void;
  onAddPhotos: () => void;
  isDark: boolean;
}

interface SlotLayout {
  x: number;
  y: number;
  width: number;
  height: number;
}

function DraggableItem({
  img,
  index,
  totalCount,
  onReorder,
  onRemove,
  slotLayouts,
  containerLayout,
  colors,
  isDark,
}: {
  img: DisplayImage;
  index: number;
  totalCount: number;
  onReorder: (from: number, to: number) => void;
  onRemove: (index: number, type: "existing" | "new") => void;
  slotLayouts: React.MutableRefObject<SlotLayout[]>;
  containerLayout: React.MutableRefObject<{ x: number; y: number }>;
  colors: ColorPalette;
  isDark: boolean;
}) {
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const scale = useSharedValue(1);
  const zIdx = useSharedValue(1);
  const wobble = useSharedValue(0);
  const dragFromIndex = useRef(index);

  dragFromIndex.current = index;

  const handleDragEnd = useCallback(
    (absX: number, absY: number, fromIdx: number) => {
      const slots = slotLayouts.current;
      const container = containerLayout.current;
      if (!slots.length) return;

      const relX = absX - container.x;
      const relY = absY - container.y;

      let closestIdx = fromIdx;
      let closestDist = Infinity;

      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const cx = slot.x + slot.width / 2;
        const cy = slot.y + slot.height / 2;
        const dist = Math.sqrt((relX - cx) ** 2 + (relY - cy) ** 2);
        if (dist < closestDist) {
          closestDist = dist;
          closestIdx = i;
        }
      }

      if (closestIdx !== fromIdx) {
        onReorder(fromIdx, closestIdx);
      }
    },
    [onReorder, slotLayouts, containerLayout]
  );

  const resetAnimations = useCallback(() => {
    translateX.value = withSpring(0, { damping: 15 });
    translateY.value = withSpring(0, { damping: 15 });
    scale.value = withSpring(1, { damping: 12 });
    cancelAnimation(wobble);
    wobble.value = withTiming(0, { duration: 100 });
    zIdx.value = 1;
  }, [translateX, translateY, scale, wobble, zIdx]);

  const gesture = Gesture.Pan()
    .activateAfterLongPress(300)
    .onStart(() => {
      zIdx.value = 100;
      scale.value = withSpring(1.1, { damping: 12 });
      wobble.value = withRepeat(
        withSequence(
          withTiming(-2, { duration: 80 }),
          withTiming(2, { duration: 80 })
        ),
        -1,
        true
      );
    })
    .onUpdate((e) => {
      translateX.value = e.translationX;
      translateY.value = e.translationY;
    })
    .onEnd((e) => {
      runOnJS(handleDragEnd)(e.absoluteX, e.absoluteY, dragFromIndex.current);
      runOnJS(resetAnimations)();
    })
    .onFinalize(() => {
      runOnJS(resetAnimations)();
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
      { rotate: `${wobble.value}deg` },
    ],
    zIndex: zIdx.value,
  }));

  const styles = React.useMemo(() => makeItemStyles(colors, isDark), [colors, isDark]);

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { x, y, width, height } = e.nativeEvent.layout;
      if (!slotLayouts.current[index]) {
        slotLayouts.current[index] = { x, y, width, height };
      } else {
        slotLayouts.current[index] = { x, y, width, height };
      }
    },
    [index, slotLayouts]
  );

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={[styles.imageSlot, animatedStyle]} onLayout={handleLayout}>
        <View style={styles.imageThumb}>
          <Image
            source={{ uri: img.uri }}
            style={styles.thumbImage}
            contentFit="cover"
            transition={200}
          />
          <View style={[styles.positionBadge, index === 0 && styles.positionBadgeFirst]}>
            <Text style={styles.positionBadgeText}>{index + 1}</Text>
          </View>
          <Pressable
            style={styles.removeImage}
            onPress={() => onRemove(index, img.type)}
          >
            <Feather name="x" size={14} color="#fff" />
          </Pressable>
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

export default function DraggableImageGrid({
  images,
  onReorder,
  onRemove,
  onAddPhotos,
  isDark,
}: Props) {
  const colors = useColors();
  const styles = React.useMemo(() => makeItemStyles(colors, isDark), [colors, isDark]);
  const slotLayouts = useRef<SlotLayout[]>([]);
  const containerLayout = useRef({ x: 0, y: 0 });
  const containerRef = useRef<View>(null);

  const measureContainer = useCallback(() => {
    if (containerRef.current) {
      (containerRef.current as any).measureInWindow(
        (x: number, y: number) => {
          containerLayout.current = { x, y };
        }
      );
    }
  }, []);

  const handleContainerLayout = useCallback(() => {
    slotLayouts.current = [];
    setTimeout(measureContainer, 50);
  }, [measureContainer]);

  return (
    <View>
      <View
        ref={containerRef}
        style={styles.grid}
        onLayout={handleContainerLayout}
      >
        <Pressable style={styles.addButton} onPress={onAddPhotos}>
          <Feather name="camera" size={24} color={colors.primary} />
          <Text style={styles.addText}>Add Photos</Text>
        </Pressable>
        {images.map((img, index) => (
          <DraggableItem
            key={`${img.type}-${index}`}
            img={img}
            index={index}
            totalCount={images.length}
            onReorder={onReorder}
            onRemove={onRemove}
            slotLayouts={slotLayouts}
            containerLayout={containerLayout}
            colors={colors}
            isDark={isDark}
          />
        ))}
      </View>
      {images.length > 1 && (
        <Text style={styles.hint}>Hold and drag to reorder</Text>
      )}
    </View>
  );
}

const makeItemStyles = (c: ColorPalette, isDark: boolean) =>
  StyleSheet.create({
    grid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: GAP,
      alignItems: "flex-start",
    },
    addButton: {
      width: ITEM_SIZE,
      height: ITEM_SIZE,
      borderRadius: 12,
      borderWidth: 2,
      borderColor: c.primary,
      borderStyle: "dashed",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
    },
    addText: {
      fontSize: 11,
      fontFamily: "Inter_500Medium",
      color: c.primary,
    },
    imageSlot: {
      width: ITEM_SIZE,
      height: ITEM_SIZE,
    },
    imageThumb: {
      width: ITEM_SIZE,
      height: ITEM_SIZE,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: c.border,
    },
    thumbImage: {
      width: "100%",
      height: "100%",
    },
    removeImage: {
      position: "absolute",
      top: 4,
      right: 4,
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: "rgba(0,0,0,0.6)",
      alignItems: "center",
      justifyContent: "center",
    },
    positionBadge: {
      position: "absolute",
      bottom: 4,
      left: 4,
      minWidth: 22,
      height: 22,
      borderRadius: 11,
      paddingHorizontal: 4,
      backgroundColor: "rgba(0,0,0,0.65)",
      alignItems: "center",
      justifyContent: "center",
    },
    positionBadgeFirst: {
      backgroundColor: c.accent,
    },
    positionBadgeText: {
      color: "#FFFFFF",
      fontSize: 11,
      fontFamily: "Inter_700Bold",
    },
    hint: {
      fontSize: 11,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      marginTop: 6,
    },
  });
