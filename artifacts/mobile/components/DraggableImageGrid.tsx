import React, { useCallback, useRef, useState, useMemo, useEffect } from "react";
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
  withTiming,
  interpolate,
  Easing,
  runOnJS,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";

const ITEM_SIZE = 100;
const GAP = 10;
const SETTLE_DURATION = 280;
const SETTLE_EASING = Easing.bezier(0.25, 0.1, 0.25, 1);
const SETTLE_CONFIG = { duration: SETTLE_DURATION, easing: SETTLE_EASING };
const SWAP_CONFIG = { duration: 320, easing: Easing.bezier(0.4, 0, 0.2, 1) };

interface DisplayImage {
  uri: string;
  type: "existing" | "new";
}

interface Props {
  images: DisplayImage[];
  onReorder: (from: number, to: number) => void;
  onRemove: (index: number, type: "existing" | "new") => void;
  onAddPhotos: () => void;
  onDragStateChange?: (isDragging: boolean) => void;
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

function findTouchedImageSlot(
  absX: number,
  absY: number,
  containerX: number,
  containerY: number,
  slots: SlotPos[]
): number {
  const relX = absX - containerX;
  const relY = absY - containerY;
  for (let i = 0; i < slots.length; i++) {
    const sx = slots[i].x;
    const sy = slots[i].y;
    if (relX >= sx && relX <= sx + ITEM_SIZE && relY >= sy && relY <= sy + ITEM_SIZE) {
      return i;
    }
  }
  return -1;
}

function DraggableSlotItem({
  img,
  dataIndex,
  slotIndex,
  isActive,
  dragX,
  dragY,
  originX,
  originY,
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
  dragX: SharedValue<number>;
  dragY: SharedValue<number>;
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
  onRemove: (index: number, type: "existing" | "new") => void;
  colors: ColorPalette;
  isDark: boolean;
}) {
  const styles = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);

  const scaleProgress = useSharedValue(isActive ? 1 : 0);
  useEffect(() => {
    scaleProgress.value = withTiming(isActive ? 1 : 0, { duration: 200, easing: Easing.out(Easing.cubic) });
  }, [isActive]);

  const animStyle = useAnimatedStyle(() => {
    const scale = interpolate(scaleProgress.value, [0, 1], [1, 1.08]);
    const shadow = interpolate(scaleProgress.value, [0, 1], [0, 12]);
    if (isActive) {
      return {
        left: originX + dragX.value,
        top: originY + dragY.value,
        transform: [{ scale }],
        zIndex: 100,
        shadowOpacity: interpolate(scaleProgress.value, [0, 1], [0, 0.25]),
        shadowRadius: shadow,
        shadowOffset: { width: 0, height: shadow / 2 },
        elevation: shadow,
      };
    }
    return {
      left: withTiming(targetX, SWAP_CONFIG),
      top: withTiming(targetY, SWAP_CONFIG),
      transform: [{ scale }],
      zIndex: 1,
      shadowOpacity: 0,
      shadowRadius: 0,
      elevation: 0,
    };
  }, [isActive, originX, originY, targetX, targetY]);

  return (
    <Animated.View style={[styles.imageSlot, { position: "absolute", shadowColor: "#000" }, animStyle]}>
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
  onDragStateChange,
  isDark,
}: Props) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);

  const [containerWidth, setContainerWidth] = useState(330);
  const containerRef = useRef<View>(null);
  const containerPosRef = useRef({ x: 0, y: 0 });

  const [activeIdx, setActiveIdx] = useState(-1);
  const [liveOrder, setLiveOrder] = useState<number[] | null>(null);
  const [originSlot, setOriginSlot] = useState<SlotPos>({ x: 0, y: 0 });
  const prevImagesRef = useRef(images);

  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const isDraggingRef = useRef(false);
  const startAbsRef = useRef({ x: 0, y: 0 });

  const baseSlots = useMemo(
    () => getSlotPositions(images.length, containerWidth),
    [images.length, containerWidth]
  );

  const gridHeight = useMemo(
    () => getGridHeight(images.length, containerWidth),
    [images.length, containerWidth]
  );

  if (prevImagesRef.current !== images) {
    prevImagesRef.current = images;
    if (liveOrder !== null && activeIdx < 0) {
      setLiveOrder(null);
    }
  }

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

  const slotsRef = useRef(baseSlots);
  slotsRef.current = baseSlots;

  const onDragStart = useCallback(
    (absX: number, absY: number) => {
      measureContainer();

      const slots = slotsRef.current;
      const touchedSlot = findTouchedImageSlot(
        absX,
        absY,
        containerPosRef.current.x,
        containerPosRef.current.y,
        slots
      );
      if (touchedSlot < 0) return;

      const order = images.map((_, i) => i);
      const dataIndex = order[touchedSlot];
      if (dataIndex === undefined) return;

      isDraggingRef.current = true;
      onDragStateChange?.(true);
      startAbsRef.current = { x: absX, y: absY };
      const startSlot = slots[touchedSlot] ?? { x: 0, y: 0 };
      liveOrderRef.current = order;
      setActiveIdx(dataIndex);
      setLiveOrder(order);
      setOriginSlot(startSlot);
    },
    [images, measureContainer, onDragStateChange]
  );

  const onDragMove = useCallback(
    (absX: number, absY: number) => {
      if (!isDraggingRef.current) return;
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

  const originSlotRef = useRef(originSlot);
  originSlotRef.current = originSlot;

  const commitReorder = useCallback(() => {
    const finalOrder = liveOrderRef.current;
    const fromDataIdx = activeIdxRef.current;

    setActiveIdx(-1);
    onDragStateChange?.(false);

    if (finalOrder && fromDataIdx >= 0) {
      const toSlot = finalOrder.indexOf(fromDataIdx);
      if (fromDataIdx !== toSlot) {
        onReorder(fromDataIdx, toSlot);
      } else {
        setLiveOrder(null);
      }
    } else {
      setLiveOrder(null);
    }
  }, [onReorder, onDragStateChange]);

  const onDragEnd = useCallback(() => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;

    const finalOrder = liveOrderRef.current;
    const fromDataIdx = activeIdxRef.current;
    const finalSlotIdx = finalOrder.indexOf(fromDataIdx);
    const slots = slotsRef.current;
    const finalSlotPos = slots[finalSlotIdx];
    const origin = originSlotRef.current;

    if (finalSlotPos) {
      const deltaX = finalSlotPos.x - origin.x;
      const deltaY = finalSlotPos.y - origin.y;
      dragX.value = withTiming(deltaX, SETTLE_CONFIG);
      dragY.value = withTiming(deltaY, SETTLE_CONFIG);
    }

    setTimeout(commitReorder, SETTLE_DURATION + 50);
  }, [commitReorder, dragX, dragY]);

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .activateAfterLongPress(300)
        .onStart((e) => {
          dragX.value = 0;
          dragY.value = 0;
          runOnJS(onDragStart)(e.absoluteX, e.absoluteY);
        })
        .onUpdate((e) => {
          dragX.value = e.translationX;
          dragY.value = e.translationY;
          runOnJS(onDragMove)(e.absoluteX, e.absoluteY);
        })
        .onEnd(() => {
          runOnJS(onDragEnd)();
        })
        .onFinalize(() => {
          runOnJS(onDragEnd)();
        }),
    [onDragStart, onDragMove, onDragEnd, dragX, dragY]
  );

  return (
    <View>
      <GestureDetector gesture={gesture}>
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
              <DraggableSlotItem
                key={img.uri}
                img={img}
                dataIndex={dataIndex}
                slotIndex={slotIndex}
                isActive={isActive}
                dragX={dragX}
                dragY={dragY}
                originX={isActive ? originSlot.x : slotPos.x}
                originY={isActive ? originSlot.y : slotPos.y}
                targetX={slotPos.x}
                targetY={slotPos.y}
                onRemove={onRemove}
                colors={colors}
                isDark={isDark}
              />
            );
          })}
        </View>
      </GestureDetector>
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
