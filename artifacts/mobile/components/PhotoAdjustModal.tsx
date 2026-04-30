import React, { useCallback, useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  Dimensions,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";

export interface PendingAsset {
  uri: string;
  imgW: number;
  imgH: number;
}

interface EditingState {
  uri: string;
  rotation: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  imgW: number;
  imgH: number;
}

interface Props {
  assets: PendingAsset[];
  startIndex: number;
  onComplete: (editedUris: string[]) => void;
  onCancel: () => void;
}

const CARD_ASPECT = 4 / 3;
const PREVIEW_W = Dimensions.get("window").width - 56;
const PREVIEW_H = PREVIEW_W / CARD_ASPECT;

export default function PhotoAdjustModal({
  assets,
  startIndex,
  onComplete,
  onCancel,
}: Props) {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(
    () => createStyles(colors, isDark),
    [colors, isDark]
  );

  const [queue, setQueue] = useState<PendingAsset[]>([]);
  const [accumulator, setAccumulator] = useState<string[]>([]);
  const [editing, setEditing] = useState<EditingState | null>(null);

  const gestureScale = useSharedValue(1);
  const gestureTransX = useSharedValue(0);
  const gestureTransY = useSharedValue(0);
  const savedScale = useSharedValue(1);
  const savedTransX = useSharedValue(0);
  const savedTransY = useSharedValue(0);

  const resetGestureValues = useCallback(() => {
    gestureScale.value = 1;
    gestureTransX.value = 0;
    gestureTransY.value = 0;
    savedScale.value = 1;
    savedTransX.value = 0;
    savedTransY.value = 0;
  }, []);

  useEffect(() => {
    if (assets.length > 0 && queue.length === 0 && !editing) {
      const [first, ...rest] = assets;
      setQueue(rest);
      setAccumulator([]);
      setEditing({
        uri: first.uri,
        rotation: 0,
        scale: 1,
        offsetX: 0,
        offsetY: 0,
        imgW: first.imgW,
        imgH: first.imgH,
      });
    }
    if (assets.length === 0 && (queue.length > 0 || editing || accumulator.length > 0)) {
      setQueue([]);
      setAccumulator([]);
      setEditing(null);
    }
  }, [assets]);

  useEffect(() => {
    if (editing) {
      gestureScale.value = editing.scale;
      gestureTransX.value = editing.offsetX;
      gestureTransY.value = editing.offsetY;
      savedScale.value = editing.scale;
      savedTransX.value = editing.offsetX;
      savedTransY.value = editing.offsetY;
    }
  }, [editing?.uri]);

  const syncGestureToState = useCallback((s: number, tx: number, ty: number) => {
    setEditing((prev) => (prev ? { ...prev, scale: s, offsetX: tx, offsetY: ty } : null));
  }, []);

  const pinchGesture = Gesture.Pinch()
    .onUpdate((e) => {
      const newScale = Math.min(3, Math.max(0.5, savedScale.value * e.scale));
      gestureScale.value = newScale;
    })
    .onEnd(() => {
      savedScale.value = gestureScale.value;
      runOnJS(syncGestureToState)(
        gestureScale.value,
        gestureTransX.value,
        gestureTransY.value
      );
    });

  const panGesture = Gesture.Pan()
    .onUpdate((e) => {
      gestureTransX.value = savedTransX.value + e.translationX;
      gestureTransY.value = savedTransY.value + e.translationY;
    })
    .onEnd(() => {
      savedTransX.value = gestureTransX.value;
      savedTransY.value = gestureTransY.value;
      runOnJS(syncGestureToState)(
        gestureScale.value,
        gestureTransX.value,
        gestureTransY.value
      );
    });

  const composedGesture = Gesture.Simultaneous(pinchGesture, panGesture);

  const animatedImageStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: gestureTransX.value },
      { translateY: gestureTransY.value },
      { scale: gestureScale.value },
    ],
  }));

  const applyEdit = useCallback(async () => {
    if (!editing) return;

    let resultUri = editing.uri;
    try {
      const { manipulateAsync, SaveFormat } = await import("expo-image-manipulator");
      const actions: any[] = [];
      const rot = ((editing.rotation % 360) + 360) % 360;
      const { scale: userScale, offsetX, offsetY, imgW, imgH } = editing;
      const areaW = PREVIEW_W;
      const areaH = PREVIEW_H + 60;

      if (imgW > 0 && imgH > 0) {
        const containScale = Math.min(areaW / imgW, areaH / imgH);
        const displayW = imgW * containScale;
        const displayH = imgH * containScale;
        const padX = (areaW - displayW) / 2;
        const padY = (areaH - displayH) / 2;

        const rotRad = (rot * Math.PI) / 180;
        const cosR = Math.cos(rotRad);
        const sinR = Math.sin(rotRad);
        const cx = areaW / 2;
        const cy = areaH / 2;

        const mapScreenToImg = (sx: number, sy: number) => {
          const vx = (sx - cx - offsetX) / userScale + cx;
          const vy = (sy - cy - offsetY) / userScale + cy;
          const dx = vx - cx;
          const dy = vy - cy;
          const urx = dx * cosR + dy * sinR + cx;
          const ury = -dx * sinR + dy * cosR + cy;
          return {
            x: (urx - padX) / containScale,
            y: (ury - padY) / containScale,
          };
        };

        const c0 = mapScreenToImg(0, 0);
        const c1 = mapScreenToImg(PREVIEW_W, 0);
        const c2 = mapScreenToImg(PREVIEW_W, PREVIEW_H);
        const c3 = mapScreenToImg(0, PREVIEW_H);

        const allX = [c0.x, c1.x, c2.x, c3.x];
        const allY = [c0.y, c1.y, c2.y, c3.y];
        const minX = Math.min(...allX);
        const minY = Math.min(...allY);
        const maxX = Math.max(...allX);
        const maxY = Math.max(...allY);

        const cropX = Math.max(0, Math.round(minX));
        const cropY = Math.max(0, Math.round(minY));
        const cropRight = Math.min(imgW, Math.round(maxX));
        const cropBottom = Math.min(imgH, Math.round(maxY));
        const cropW = cropRight - cropX;
        const cropH = cropBottom - cropY;

        if (cropW > 0 && cropH > 0) {
          actions.push({
            crop: { originX: cropX, originY: cropY, width: cropW, height: cropH },
          });
        }
      }

      if (((editing.rotation % 360) + 360) % 360 !== 0) {
        actions.push({ rotate: ((editing.rotation % 360) + 360) % 360 });
      }
      actions.push({ resize: { width: 800 } });
      const result = await manipulateAsync(editing.uri, actions, {
        compress: 0.6,
        format: SaveFormat.JPEG,
      });
      resultUri = result.uri;
    } catch {
      // Fall through with original uri
    }

    const nextAccumulator = [...accumulator, resultUri];

    if (queue.length > 0) {
      const [next, ...rest] = queue;
      setQueue(rest);
      setAccumulator(nextAccumulator);
      resetGestureValues();
      setEditing({
        uri: next.uri,
        rotation: 0,
        scale: 1,
        offsetX: 0,
        offsetY: 0,
        imgW: next.imgW,
        imgH: next.imgH,
      });
    } else {
      setEditing(null);
      setQueue([]);
      setAccumulator([]);
      resetGestureValues();
      onComplete(nextAccumulator);
    }
  }, [editing, queue, accumulator, onComplete, resetGestureValues]);

  const handleCancel = useCallback(() => {
    setEditing(null);
    setQueue([]);
    setAccumulator([]);
    resetGestureValues();
    onCancel();
  }, [onCancel, resetGestureValues]);

  const visible = assets.length > 0 && editing !== null;
  const totalCount = startIndex + assets.length;
  const currentLabel = startIndex + accumulator.length + 1;

  return (
    <Modal visible={visible} animationType="slide" transparent statusBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={styles.editorOverlay}>
          <View style={styles.editorContainer}>
            <View style={styles.editorHeader}>
              <Text style={styles.editorTitle}>Adjust Photo</Text>
              <Text style={styles.editorSubtitle}>
                {totalCount > 1
                  ? `Photo ${currentLabel} of ${totalCount}`
                  : `Photo ${currentLabel}`}
              </Text>
            </View>

            <View
              style={[
                styles.editorPreviewOuter,
                { width: PREVIEW_W, height: PREVIEW_H + 60 },
              ]}
            >
              <GestureDetector gesture={composedGesture}>
                <Animated.View
                  style={[
                    styles.editorGestureArea,
                    { width: PREVIEW_W, height: PREVIEW_H + 60 },
                  ]}
                >
                  {editing && (
                    <Animated.View
                      style={[
                        {
                          width: PREVIEW_W,
                          height: PREVIEW_H + 60,
                          alignItems: "center",
                          justifyContent: "center",
                        },
                        animatedImageStyle,
                      ]}
                    >
                      <Image
                        source={{ uri: editing.uri }}
                        style={{
                          width: PREVIEW_W,
                          height: PREVIEW_H + 60,
                          transform: [{ rotate: `${editing.rotation}deg` }],
                        }}
                        contentFit="contain"
                      />
                    </Animated.View>
                  )}
                </Animated.View>
              </GestureDetector>
              <View
                style={[
                  styles.cardFrameBorder,
                  { width: PREVIEW_W, height: PREVIEW_H },
                ]}
                pointerEvents="none"
              >
                <View style={styles.cardFrameOverlay}>
                  <Text style={styles.cardFrameLabel}>Card preview</Text>
                </View>
              </View>
            </View>

            <View style={styles.editorHint}>
              <Feather name="info" size={14} color={colors.textMuted} />
              <Text style={styles.editorHintText}>
                Pinch to zoom, drag to position your photo in the card frame
              </Text>
            </View>

            <View style={styles.editorControls}>
              <Pressable
                style={styles.editorBtn}
                onPress={() =>
                  editing &&
                  setEditing({ ...editing, rotation: editing.rotation - 90 })
                }
              >
                <Feather name="rotate-ccw" size={20} color={colors.text} />
                <Text style={styles.editorBtnText}>Left</Text>
              </Pressable>
              <Pressable
                style={styles.editorBtn}
                onPress={() => {
                  resetGestureValues();
                  if (editing) {
                    setEditing({ ...editing, offsetX: 0, offsetY: 0, scale: 1 });
                  }
                }}
              >
                <Feather name="maximize" size={20} color={colors.text} />
                <Text style={styles.editorBtnText}>Reset</Text>
              </Pressable>
              <Pressable
                style={styles.editorBtn}
                onPress={() =>
                  editing &&
                  setEditing({ ...editing, rotation: editing.rotation + 90 })
                }
              >
                <Feather name="rotate-cw" size={20} color={colors.text} />
                <Text style={styles.editorBtnText}>Right</Text>
              </Pressable>
            </View>

            <View style={styles.editorActions}>
              <Pressable style={styles.editorSkipBtn} onPress={handleCancel}>
                <Feather name="arrow-left" size={16} color={colors.textSecondary} />
                <Text style={styles.editorSkipText}>Back</Text>
              </Pressable>
              <Pressable style={styles.editorConfirmBtn} onPress={applyEdit}>
                <LinearGradient
                  colors={colors.gradient as unknown as string[]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.editorConfirmGradient}
                >
                  <Feather name="check" size={18} color={colors.white} />
                  <Text style={styles.editorConfirmText}>Use Photo</Text>
                </LinearGradient>
              </Pressable>
            </View>
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const createStyles = (c: ColorPalette, isDark: boolean) =>
  StyleSheet.create({
    editorOverlay: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.7)",
      justifyContent: "flex-end",
    },
    editorContainer: {
      backgroundColor: c.background,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingTop: 20,
      paddingBottom: 40,
      paddingHorizontal: 20,
    },
    editorHeader: {
      alignItems: "center",
      marginBottom: 16,
    },
    editorTitle: {
      fontSize: 18,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    editorSubtitle: {
      fontSize: 13,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      marginTop: 4,
    },
    editorPreviewOuter: {
      alignSelf: "center",
      borderRadius: 14,
      backgroundColor: isDark ? "#1E2322" : "#F0F0F0",
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 10,
    },
    editorGestureArea: {
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    cardFrameBorder: {
      position: "absolute",
      top: 0,
      alignSelf: "center",
      borderWidth: 2.5,
      borderColor: c.accent,
      borderRadius: 14,
    },
    cardFrameOverlay: {
      position: "absolute",
      top: 6,
      right: 6,
      backgroundColor: "rgba(0,0,0,0.45)",
      borderRadius: 6,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    cardFrameLabel: {
      fontSize: 10,
      fontFamily: "Inter_500Medium",
      color: "#fff",
    },
    editorHint: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginBottom: 16,
      paddingHorizontal: 4,
    },
    editorHintText: {
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      flex: 1,
    },
    editorControls: {
      flexDirection: "row",
      justifyContent: "center",
      gap: 10,
      marginBottom: 8,
    },
    editorBtn: {
      alignItems: "center",
      gap: 4,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: 10,
      backgroundColor: isDark ? "#242928" : c.surfaceLight,
      minWidth: 64,
    },
    editorBtnText: {
      fontSize: 12,
      fontFamily: "Inter_500Medium",
      color: c.text,
    },
    editorActions: {
      flexDirection: "row",
      gap: 12,
      marginTop: 8,
    },
    editorSkipBtn: {
      flex: 1,
      flexDirection: "row",
      gap: 6,
      paddingVertical: 14,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1.5,
      borderColor: c.border,
    },
    editorSkipText: {
      fontSize: 15,
      fontFamily: "Inter_600SemiBold",
      color: c.textSecondary,
    },
    editorConfirmBtn: {
      flex: 2,
      borderRadius: 12,
      overflow: "hidden",
    },
    editorConfirmGradient: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 14,
      borderRadius: 12,
    },
    editorConfirmText: {
      fontSize: 15,
      fontFamily: "Inter_600SemiBold",
      color: c.white,
    },
  });
