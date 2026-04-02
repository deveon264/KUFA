import React, { useState, useCallback, useEffect } from "react";
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  Pressable,
  ScrollView,
  Platform,
  ActivityIndicator,
  Alert,
  Modal,
  Dimensions,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { useGetCategories, useCreateListing, CreateListingRequestCondition, uploadListingImage, getGetListingsQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { useSharedValue, useAnimatedStyle, runOnJS } from "react-native-reanimated";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { CONDITION_LABELS, NAMIBIAN_CITIES } from "@/constants/categories";

export default function PostScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const { data: rawCategories } = useGetCategories();
  const categories = rawCategories ?? [];
  const createListingMutation = useCreateListing();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [condition, setCondition] = useState<CreateListingRequestCondition | "">(CreateListingRequestCondition.good);
  const [city, setCity] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [priceType, setPriceType] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showCities, setShowCities] = useState(false);
  const [editingImage, setEditingImage] = useState<{ uri: string; rotation: number; scale: number; offsetX: number; offsetY: number; imgW: number; imgH: number } | null>(null);
  const [editingPendingImages, setEditingPendingImages] = useState<{ uri: string; imgW: number; imgH: number }[]>([]);

  const gestureScale = useSharedValue(1);
  const gestureTransX = useSharedValue(0);
  const gestureTransY = useSharedValue(0);
  const savedScale = useSharedValue(1);
  const savedTransX = useSharedValue(0);
  const savedTransY = useSharedValue(0);

  const syncGestureToState = useCallback((s: number, tx: number, ty: number) => {
    setEditingImage((prev) => prev ? { ...prev, scale: s, offsetX: tx, offsetY: ty } : null);
  }, []);

  const resetGestureValues = useCallback(() => {
    gestureScale.value = 1;
    gestureTransX.value = 0;
    gestureTransY.value = 0;
    savedScale.value = 1;
    savedTransX.value = 0;
    savedTransY.value = 0;
  }, []);

  useEffect(() => {
    if (editingImage) {
      gestureScale.value = editingImage.scale;
      gestureTransX.value = editingImage.offsetX;
      gestureTransY.value = editingImage.offsetY;
      savedScale.value = editingImage.scale;
      savedTransX.value = editingImage.offsetX;
      savedTransY.value = editingImage.offsetY;
    }
  }, [editingImage?.uri]);

  const pinchGesture = Gesture.Pinch()
    .onUpdate((e) => {
      const newScale = Math.min(3, Math.max(0.5, savedScale.value * e.scale));
      gestureScale.value = newScale;
    })
    .onEnd(() => {
      savedScale.value = gestureScale.value;
      runOnJS(syncGestureToState)(gestureScale.value, gestureTransX.value, gestureTransY.value);
    });

  const panGesture = Gesture.Pan()
    .onUpdate((e) => {
      gestureTransX.value = savedTransX.value + e.translationX;
      gestureTransY.value = savedTransY.value + e.translationY;
    })
    .onEnd(() => {
      savedTransX.value = gestureTransX.value;
      savedTransY.value = gestureTransY.value;
      runOnJS(syncGestureToState)(gestureScale.value, gestureTransX.value, gestureTransY.value);
    });

  const composedGesture = Gesture.Simultaneous(pinchGesture, panGesture);

  const animatedImageStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: gestureTransX.value },
      { translateY: gestureTransY.value },
      { scale: gestureScale.value },
    ],
  }));

  const NO_CONDITION_CATEGORIES = ["Jobs", "Services", "Other"];
  const PRICE_TYPE_CATEGORIES = ["Jobs", "Services"];
  const WEIGHT_PRICE_CATEGORIES = ["Food"];
  const selectedCategoryName = categories.find((c) => c.id === categoryId)?.name ?? "";
  const conditionRequired = categoryId !== null && !NO_CONDITION_CATEGORIES.includes(selectedCategoryName);
  const showPriceType = categoryId !== null && PRICE_TYPE_CATEGORIES.includes(selectedCategoryName);
  const showWeightPrice = categoryId !== null && WEIGHT_PRICE_CATEGORIES.includes(selectedCategoryName);

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const pickImages = async () => {
    const remaining = 5 - images.length;
    if (remaining <= 0) {
      Alert.alert("Limit Reached", "You can only add up to 5 photos");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      quality: 0.7,
      selectionLimit: remaining,
    });

    if (!result.canceled && result.assets.length > 0) {
      const assets = result.assets.slice(0, remaining);
      const pending = assets.slice(1).map((a) => ({ uri: a.uri, imgW: a.width, imgH: a.height }));
      setEditingPendingImages(pending);
      setEditingImage({ uri: assets[0].uri, rotation: 0, scale: 1, offsetX: 0, offsetY: 0, imgW: assets[0].width, imgH: assets[0].height });
    }
  };

  const CARD_ASPECT = 4 / 3;
  const PREVIEW_W = Dimensions.get("window").width - 56;
  const PREVIEW_H = PREVIEW_W / CARD_ASPECT;

  const applyImageEdit = useCallback(async () => {
    if (!editingImage) return;
    try {
      const { manipulateAsync, SaveFormat } = await import("expo-image-manipulator");
      const actions: any[] = [];
      const rot = ((editingImage.rotation % 360) + 360) % 360;
      const { scale: userScale, offsetX, offsetY, imgW, imgH } = editingImage;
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
          actions.push({ crop: { originX: cropX, originY: cropY, width: cropW, height: cropH } });
        }
      }

      if (rot !== 0) actions.push({ rotate: rot });
      actions.push({ resize: { width: 800 } });
      const result = await manipulateAsync(editingImage.uri, actions, { compress: 0.6, format: SaveFormat.JPEG });
      setImages((prev) => [...prev, result.uri].slice(0, 5));
    } catch {
      setImages((prev) => [...prev, editingImage.uri].slice(0, 5));
    }

    if (editingPendingImages.length > 0) {
      const [next, ...rest] = editingPendingImages;
      setEditingPendingImages(rest);
      setEditingImage({ uri: next.uri, rotation: 0, scale: 1, offsetX: 0, offsetY: 0, imgW: next.imgW, imgH: next.imgH });
    } else {
      setEditingImage(null);
      setEditingPendingImages([]);
    }
  }, [editingImage, editingPendingImages, PREVIEW_W, PREVIEW_H]);

  const goBackFromEditor = useCallback(() => {
    setEditingImage(null);
    setEditingPendingImages([]);
  }, []);

  const removeImage = (index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  };

  const convertToBase64 = async (uri: string): Promise<string> => {
    if (uri.startsWith("data:")) return uri.split(",")[1];
    const response = await fetch(uri);
    const blob = await response.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = reader.result as string;
        resolve(result.split(",")[1]);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  };

  const handleSubmit = async () => {
    if (!title || !description || !price || !categoryId || !city) {
      Alert.alert("Missing Fields", "Please fill in all required fields");
      return;
    }
    if (conditionRequired && !condition) {
      Alert.alert("Missing Fields", "Please select a condition for this listing");
      return;
    }

    setLoading(true);
    try {
      const base64Results = await Promise.all(
        images.map((uri) => convertToBase64(uri))
      );
      const uploadResults = await Promise.all(
        base64Results.map((b64, i) =>
          uploadListingImage({ imageBase64: b64, fileName: `listing_${Date.now()}_${i}.jpg` })
        )
      );
      const uploadedUrls = uploadResults.map((r) => r.url);

      await createListingMutation.mutateAsync({
        data: {
          title,
          description,
          price: parseFloat(price),
          categoryId,
          condition: condition || null,
          city,
          images: uploadedUrls,
          priceType: (showPriceType || showWeightPrice) ? priceType : null,
        } as any,
      });
      await queryClient.invalidateQueries({ queryKey: ["/api/listings"] });
      router.back();
    } catch (e: unknown) {
      const errorMessage = e instanceof Error ? e.message : "Failed to post listing";
      Alert.alert("Error", errorMessage);
    } finally {
      setLoading(false);
    }
  };

  if (!token) {
    return (
      <View style={styles.container}>
        <LinearGradient
          colors={colors.gradient as unknown as string[]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[styles.header, { paddingTop: insets.top + webTopInset + 8 }]}
        >
          <Pressable onPress={() => router.back()}>
            <Feather name="x" size={24} color={colors.white} />
          </Pressable>
          <Text style={styles.headerTitle}>Post a Listing</Text>
          <View style={{ width: 24 }} />
        </LinearGradient>
        <View style={styles.authPrompt}>
          <View style={styles.authIconWrap}>
            <Feather name="lock" size={48} color={colors.primary} />
          </View>
          <Text style={styles.authTitle}>Account Required</Text>
          <Text style={styles.authSubtitle}>
            You need to sign in or create an account before you can post a listing.
          </Text>
          <Pressable
            style={styles.authButton}
            onPress={() => router.push("/auth")}
          >
            <LinearGradient
              colors={colors.gradient as unknown as string[]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.authButtonGradient}
            >
              <Text style={styles.authButtonText}>Sign In / Register</Text>
            </LinearGradient>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient as unknown as string[]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.header, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()}>
          <Feather name="x" size={24} color={colors.white} />
        </Pressable>
        <Text style={styles.headerTitle}>Post a Listing</Text>
        <View style={{ width: 24 }} />
      </LinearGradient>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={{ paddingBottom: insets.bottom + webBottomInset + 100 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.imageSection}>
          <Text style={styles.label}>Photos (up to 5)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.imageRow}>
            <Pressable style={styles.addImageButton} onPress={pickImages}>
              <Feather name="camera" size={24} color={colors.primary} />
              <Text style={styles.addImageText}>Add Photos</Text>
            </Pressable>
            {images.map((uri, index) => (
              <View key={index} style={styles.imageThumb}>
                <Image source={{ uri }} style={styles.thumbImage} contentFit="cover" />
                <View style={styles.imageOrderBadge}>
                  <Text style={styles.imageOrderText}>{index + 1}</Text>
                </View>
                <Pressable style={styles.removeImage} onPress={() => removeImage(index)}>
                  <Feather name="x" size={14} color={colors.white} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        </View>

        <View style={styles.formSection}>
          <View style={styles.inputGroup}>
            <Text style={styles.label}>Title *</Text>
            <TextInput
              style={styles.input}
              value={title}
              onChangeText={setTitle}
              placeholder="What are you selling?"
              placeholderTextColor={colors.textMuted}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Description *</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              value={description}
              onChangeText={setDescription}
              placeholder="Describe your item..."
              placeholderTextColor={colors.textMuted}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Price (N$) *</Text>
            <TextInput
              style={styles.input}
              value={price}
              onChangeText={setPrice}
              placeholder="0.00"
              placeholderTextColor={colors.textMuted}
              keyboardType="numeric"
            />
            {showPriceType && (
              <View style={styles.priceTypeRow}>
                {[
                  { key: "per_hour", label: "Per Hour" },
                  { key: "per_day", label: "Per Day" },
                  { key: "per_week", label: "Per Week" },
                  { key: "per_month", label: "Per Month" },
                ].map((pt) => (
                  <Pressable
                    key={pt.key}
                    style={[styles.chip, priceType === pt.key && styles.chipActive]}
                    onPress={() => setPriceType(priceType === pt.key ? null : pt.key)}
                  >
                    <Text style={[styles.chipText, priceType === pt.key && styles.chipTextActive]}>
                      {pt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            {showWeightPrice && (
              <View style={styles.priceTypeRow}>
                {[
                  { key: "per_kg", label: "Per KG" },
                  { key: "per_gram", label: "Per Gram" },
                  { key: "per_portion", label: "Per Portion" },
                  { key: "per_plate", label: "Per Plate" },
                ].map((pt) => (
                  <Pressable
                    key={pt.key}
                    style={[styles.chip, priceType === pt.key && styles.chipActive]}
                    onPress={() => setPriceType(priceType === pt.key ? null : pt.key)}
                  >
                    <Text style={[styles.chipText, priceType === pt.key && styles.chipTextActive]}>
                      {pt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Category *</Text>
            <View style={styles.chipRow}>
              {categories.map((cat) => (
                <Pressable
                  key={cat.id}
                  style={[styles.chip, categoryId === cat.id && styles.chipActive]}
                  onPress={() => setCategoryId(cat.id)}
                >
                  <Text style={[styles.chipText, categoryId === cat.id && styles.chipTextActive]}>
                    {cat.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Condition{conditionRequired ? " *" : " (optional)"}</Text>
            <View style={styles.chipRow}>
              {Object.entries(CONDITION_LABELS).map(([key, label]) => (
                <Pressable
                  key={key}
                  style={[styles.chip, condition === key && styles.chipActive]}
                  onPress={() => {
                    if (!conditionRequired && condition === key) {
                      setCondition("");
                    } else {
                      setCondition(key as CreateListingRequestCondition);
                    }
                  }}
                >
                  <Text style={[styles.chipText, condition === key && styles.chipTextActive]}>
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Location *</Text>
            <Pressable style={styles.input} onPress={() => setShowCities(!showCities)}>
              <Text style={city ? styles.inputText : styles.placeholderText}>
                {city || "Select your city"}
              </Text>
            </Pressable>
            {showCities && (
              <View style={styles.cityList}>
                <ScrollView nestedScrollEnabled showsVerticalScrollIndicator style={{ maxHeight: 250 }}>
                  {NAMIBIAN_CITIES.map((c) => (
                    <Pressable
                      key={c}
                      style={[styles.cityItem, city === c && styles.cityItemActive]}
                      onPress={() => {
                        setCity(c);
                        setShowCities(false);
                      }}
                    >
                      <Text style={[styles.cityText, city === c && styles.cityTextActive]}>{c}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            )}
          </View>
        </View>
      </ScrollView>

      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + webBottomInset + 8 }]}>
        <Pressable
          style={[styles.postButton, loading && styles.postButtonDisabled]}
          onPress={handleSubmit}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color={colors.background} />
          ) : (
            <Text style={styles.postButtonText}>Post Listing</Text>
          )}
        </Pressable>
      </View>

      <Modal visible={!!editingImage} animationType="slide" transparent statusBarTranslucent>
        <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={styles.editorOverlay}>
          <View style={styles.editorContainer}>
            <View style={styles.editorHeader}>
              <Text style={styles.editorTitle}>Adjust Photo</Text>
              <Text style={styles.editorSubtitle}>
                {editingPendingImages.length > 0
                  ? `Photo ${images.length + 1} of ${images.length + 1 + editingPendingImages.length}`
                  : `Photo ${images.length + 1}`}
              </Text>
            </View>

            <View style={[styles.editorPreviewOuter, { width: PREVIEW_W, height: PREVIEW_H + 60 }]}>
              <GestureDetector gesture={composedGesture}>
                <Animated.View style={[styles.editorGestureArea, { width: PREVIEW_W, height: PREVIEW_H + 60 }]}>
                  {editingImage && (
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
                        source={{ uri: editingImage.uri }}
                        style={{
                          width: PREVIEW_W,
                          height: PREVIEW_H + 60,
                          transform: [{ rotate: `${editingImage.rotation}deg` }],
                        }}
                        contentFit="contain"
                      />
                    </Animated.View>
                  )}
                </Animated.View>
              </GestureDetector>
              <View style={[styles.cardFrameBorder, { width: PREVIEW_W, height: PREVIEW_H }]} pointerEvents="none">
                <View style={styles.cardFrameOverlay}>
                  <Text style={styles.cardFrameLabel}>Card preview</Text>
                </View>
              </View>
            </View>

            <View style={styles.editorHint}>
              <Feather name="info" size={14} color={colors.textMuted} />
              <Text style={styles.editorHintText}>Pinch to zoom, drag to position your photo in the card frame</Text>
            </View>

            <View style={styles.editorControls}>
              <Pressable
                style={styles.editorBtn}
                onPress={() => editingImage && setEditingImage({ ...editingImage, rotation: editingImage.rotation - 90 })}
              >
                <Feather name="rotate-ccw" size={20} color={colors.text} />
                <Text style={styles.editorBtnText}>Left</Text>
              </Pressable>
              <Pressable
                style={styles.editorBtn}
                onPress={() => {
                  resetGestureValues();
                  editingImage && setEditingImage({ ...editingImage, offsetX: 0, offsetY: 0, scale: 1 });
                }}
              >
                <Feather name="maximize" size={20} color={colors.text} />
                <Text style={styles.editorBtnText}>Reset</Text>
              </Pressable>
              <Pressable
                style={styles.editorBtn}
                onPress={() => editingImage && setEditingImage({ ...editingImage, rotation: editingImage.rotation + 90 })}
              >
                <Feather name="rotate-cw" size={20} color={colors.text} />
                <Text style={styles.editorBtnText}>Right</Text>
              </Pressable>
            </View>

            <View style={styles.editorActions}>
              <Pressable style={styles.editorSkipBtn} onPress={goBackFromEditor}>
                <Feather name="arrow-left" size={16} color={colors.textSecondary} />
                <Text style={styles.editorSkipText}>Back</Text>
              </Pressable>
              <Pressable style={styles.editorConfirmBtn} onPress={applyImageEdit}>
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
    </View>
  );
}

const createStyles = (c: ColorPalette, isDark = false) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 0,
    backgroundColor: c.primary,
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: "Inter_700Bold",
    color: c.white,
  },
  scroll: {
    flex: 1,
  },
  imageSection: {
    padding: 16,
    gap: 10,
  },
  imageRow: {
    gap: 10,
  },
  addImageButton: {
    width: 100,
    height: 100,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: c.primary,
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  addImageText: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
    color: c.primary,
  },
  imageThumb: {
    width: 100,
    height: 100,
    borderRadius: 12,
    overflow: "hidden",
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
  imageOrderBadge: {
    position: "absolute",
    bottom: 4,
    left: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: c.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  imageOrderText: {
    fontSize: 11,
    fontFamily: "Inter_700Bold",
    color: c.white,
  },
  formSection: {
    padding: 16,
    gap: 18,
  },
  inputGroup: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
    color: isDark ? "#cecfcf" : c.textSecondary,
  },
  input: {
    backgroundColor: c.inputBg,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.text,
    borderWidth: 1,
    borderColor: c.inputBorder,
  },
  inputText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.text,
  },
  placeholderText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  textArea: {
    minHeight: 100,
  },
  priceTypeRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: isDark ? "#242928" : c.surfaceLight,
    borderWidth: 1.5,
    borderColor: c.inputBorder,
  },
  chipActive: {
    backgroundColor: c.accentMuted,
    borderColor: c.accent,
    borderWidth: 1.5,
  },
  chipText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: c.textSecondary,
  },
  chipTextActive: {
    color: c.text,
    fontFamily: "Inter_600SemiBold",
  },
  cityList: {
    backgroundColor: isDark ? "#242928" : c.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
    overflow: "hidden",
    marginTop: 6,
    maxHeight: 250,
  },
  cityItem: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
    flexDirection: "row",
    alignItems: "center",
  },
  cityItemActive: {
    backgroundColor: c.accentMuted,
  },
  cityText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.text,
  },
  cityTextActive: {
    color: c.accent,
    fontFamily: "Inter_600SemiBold",
  },
  bottomBar: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: c.tabBar,
  },
  postButton: {
    backgroundColor: c.primary,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: "center",
  },
  postButtonDisabled: {
    opacity: 0.7,
  },
  postButtonText: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
  authPrompt: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    gap: 16,
  },
  authIconWrap: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: isDark ? "rgba(244,155,77,0.15)" : "rgba(244,155,77,0.1)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
  },
  authTitle: {
    fontSize: 22,
    fontFamily: "Inter_700Bold",
    color: c.text,
    textAlign: "center",
  },
  authSubtitle: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    textAlign: "center",
    lineHeight: 22,
    marginBottom: 8,
  },
  authButton: {
    width: "100%",
    borderRadius: 14,
    overflow: "hidden",
  },
  authButtonGradient: {
    paddingVertical: 16,
    alignItems: "center",
    borderRadius: 14,
  },
  authButtonText: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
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
