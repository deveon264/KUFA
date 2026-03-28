import React, { useCallback, useRef, useState, useMemo } from "react";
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
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";

const ITEM_SIZE = 100;
const GAP = 10;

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

interface SlotPos {
  x: number;
  y: number;
}

function getSlotPositions(count: number, containerWidth: number): SlotPos[] {
  const cols = Math.max(Math.floor(containerWidth / (ITEM_SIZE + GAP)), 1);
  const positions: SlotPos[] = [];
  for (let i = 0; i < count; i++) {
    const slot = i + 1;
    const col = slot % cols;
    const row = Math.floor(slot / cols);
    positions.push({
      x: col * (ITEM_SIZE + GAP),
      y: row * (ITEM_SIZE + GAP),
    });
  }
  return positions;
}

function getGridHeight(count: number, containerWidth: number): number {
  if (count === 0) return ITEM_SIZE;
  const cols = Math.max(Math.floor(containerWidth / (ITEM_SIZE + GAP)), 1);
  const totalSlots = count + 1;
  const rows = Math.ceil(totalSlots / cols);
  return rows * (ITEM_SIZE + GAP) - GAP;
}

function findClosestSlot(
  absX: number,
  absY: number,
  containerX: number,
  containerY: number,
  slots: SlotPos[]
): number {
  const relX = absX - containerX;
  const relY = absY - containerY;
  let closest = 0;
  let minDist = Infinity;
  for (let i = 0; i < slots.length; i++) {
    const cx = slots[i].x + ITEM_SIZE / 2;
    const cy = slots[i].y + ITEM_SIZE / 2;
    const dist = Math.sqrt((relX - cx) ** 2 + (relY - cy) ** 2);
    if (dist < minDist) {
      minDist = dist;
      closest = i;
    }
  }
  return closest;
}

function DraggableSlotItem({
  img,
  dataIndex,
  slotIndex,
  isActive,
  isDragging,
  dragTx,
  dragTy,
  targetX,
  targetY,
  onRemove,
  colors,
  isDark,
}: {
  img: DisplayImage;
  dataIndex: number;
  slotIndex: number;
  isActive: boolean;
  isDragging: boolean;
  dragTx: Animated.SharedValue<number>;
  dragTy: Animated.SharedValue<number>;
  targetX: number;
  targetY: number;
  onRemove: (index: number, type: "existing" | "new") => void;
  colors: ColorPalette;
  isDark: boolean;
}) {
  const styles = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);

  const animStyle = useAnimatedStyle(() => {
    if (isActive) {
      return {
        left: targetX,
        top: targetY,
        transform: [
          { translateX: dragTx.value },
          { translateY: dragTy.value },
          { scale: 1.08 },
        ],
        zIndex: 100,
      };
    }
    return {
      left: withSpring(targetX, { damping: 20, stiffness: 180 }),
      top: withSpring(targetY, { damping: 20, stiffness: 180 }),
      transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
      zIndex: 1,
    };
  }, [isActive, targetX, targetY]);

  return (
    <Animated.View style={[styles.imageSlot, { position: "absolute" }, animStyle]}>
      <View style={styles.imageThumb}>
        <Image
          source={{ uri: img.uri }}
          style={styles.thumbImage}
          contentFit="cover"
          transition={200}
        />
        <View
          style={[
            styles.positionBadge,
            slotIndex === 0 && styles.positionBadgeFirst,
          ]}
        >
          <Text style={styles.positionBadgeText}>{slotIndex + 1}</Text>
        </View>
        {!isActive && (
          <Pressable
            style={styles.removeImage}
            onPress={() => onRemove(dataIndex, img.type)}
          >
            <Feather name="x" size={14} color="#fff" />
          </Pressable>
        )}
      </View>
    </Animated.View>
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
  const styles = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);

  const [containerWidth, setContainerWidth] = useState(330);
  const containerRef = useRef<View>(null);
  const containerPosRef = useRef({ x: 0, y: 0 });

  const [activeIdx, setActiveIdx] = useState(-1);
  const [liveOrder, setLiveOrder] = useState<number[] | null>(null);

  const dragTx = useSharedValue(0);
  const dragTy = useSharedValue(0);
  const isDragging = useRef(false);

  const baseSlots = useMemo(
    () => getSlotPositions(images.length, containerWidth),
    [images.length, containerWidth]
  );

  const gridHeight = useMemo(
    () => getGridHeight(images.length, containerWidth),
    [images.length, containerWidth]
  );

  const currentOrder = liveOrder ?? images.map((_, i) => i);
  const liveOrderRef = useRef(currentOrder);
  liveOrderRef.current = currentOrder;
  const activeIdxRef = useRef(activeIdx);
  activeIdxRef.current = activeIdx;

  const handleContainerLayout = useCallback(
    (e: LayoutChangeEvent) => {
      setContainerWidth(e.nativeEvent.layout.width);
    },
    []
  );

  const measureContainer = useCallback(() => {
    if (containerRef.current) {
      (containerRef.current as any).measureInWindow(
        (x: number, y: number) => {
          containerPosRef.current = { x, y };
        }
      );
    }
  }, []);

  const onDragStart = useCallback(
    (dataIndex: number) => {
      measureContainer();
      isDragging.current = true;
      const order = images.map((_, i) => i);
      liveOrderRef.current = order;
      setActiveIdx(dataIndex);
      setLiveOrder(order);
    },
    [images, measureContainer]
  );

  const slotsRef = useRef(baseSlots);
  slotsRef.current = baseSlots;

  const onDragMove = useCallback(
    (absX: number, absY: number) => {
      if (!isDragging.current) return;
      const slots = slotsRef.current;
      const aIdx = activeIdxRef.current;
      if (aIdx < 0 || !slots.length) return;

      const targetSlot = findClosestSlot(
        absX,
        absY,
        containerPosRef.current.x,
        containerPosRef.current.y,
        slots
      );

      const prev = liveOrderRef.current;
      const currentSlot = prev.indexOf(aIdx);
      if (currentSlot !== targetSlot) {
        const newOrder = [...prev];
        newOrder.splice(currentSlot, 1);
        newOrder.splice(targetSlot, 0, aIdx);
        liveOrderRef.current = newOrder;
        setLiveOrder(newOrder);
      }
    },
    []
  );

  const onDragEnd = useCallback(() => {
    if (!isDragging.current) return;
    isDragging.current = false;
    const finalOrder = liveOrderRef.current;
    const fromDataIdx = activeIdxRef.current;

    setActiveIdx(-1);
    setLiveOrder(null);

    if (finalOrder && fromDataIdx >= 0) {
      const toSlot = finalOrder.indexOf(fromDataIdx);
      if (fromDataIdx !== toSlot) {
        onReorder(fromDataIdx, toSlot);
      }
    }
  }, [onReorder]);

  const gestures = useMemo(
    () =>
      images.map((_, dataIndex) =>
        Gesture.Pan()
          .activateAfterLongPress(300)
          .onStart(() => {
            dragTx.value = 0;
            dragTy.value = 0;
            runOnJS(onDragStart)(dataIndex);
          })
          .onUpdate((e) => {
            dragTx.value = e.translationX;
            dragTy.value = e.translationY;
            runOnJS(onDragMove)(e.absoluteX, e.absoluteY);
          })
          .onEnd(() => {
            dragTx.value = withTiming(0, { duration: 200 });
            dragTy.value = withTiming(0, { duration: 200 });
            runOnJS(onDragEnd)();
          })
          .onFinalize(() => {
            dragTx.value = withTiming(0, { duration: 200 });
            dragTy.value = withTiming(0, { duration: 200 });
            runOnJS(onDragEnd)();
          })
      ),
    [images.length, onDragStart, onDragMove, onDragEnd, dragTx, dragTy]
  );

  return (
    <View>
      <View
        ref={containerRef}
        style={[styles.grid, { height: gridHeight }]}
        onLayout={handleContainerLayout}
      >
        <Pressable
          style={[styles.addButton, { position: "absolute", left: 0, top: 0 }]}
          onPress={onAddPhotos}
        >
          <Feather name="camera" size={24} color={colors.primary} />
          <Text style={styles.addText}>Add Photos</Text>
        </Pressable>

        {currentOrder.map((dataIndex, slotIndex) => {
          const img = images[dataIndex];
          if (!img) return null;
          const isActive = dataIndex === activeIdx;
          const slotPos = baseSlots[slotIndex];
          if (!slotPos) return null;

          return (
            <GestureDetector key={`img-${dataIndex}`} gesture={gestures[dataIndex]}>
              <View style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0 }}>
                <DraggableSlotItem
                  img={img}
                  dataIndex={dataIndex}
                  slotIndex={slotIndex}
                  isActive={isActive}
                  isDragging={activeIdx >= 0}
                  dragTx={dragTx}
                  dragTy={dragTy}
                  targetX={slotPos.x}
                  targetY={slotPos.y}
                  onRemove={onRemove}
                  colors={colors}
                  isDark={isDark}
                />
              </View>
            </GestureDetector>
          );
        })}
      </View>
      {images.length > 1 && (
        <Text style={styles.hint}>Hold and drag to reorder</Text>
      )}
    </View>
  );
}

const makeStyles = (c: ColorPalette, isDark: boolean) =>
  StyleSheet.create({
    grid: {
      position: "relative",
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
