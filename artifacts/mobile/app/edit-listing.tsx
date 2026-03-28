import React, { useState, useEffect, useRef } from "react";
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
  Animated,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import {
  useGetListingById,
  useGetCategories,
  useUpdateListing,
  CreateListingRequestCondition,
  uploadListingImage,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { CONDITION_LABELS, NAMIBIAN_CITIES } from "@/constants/categories";

export default function EditListingScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { token, user } = useAuth();
  const listingId = parseInt(id || "0");

  const { data: listing, isLoading: loadingListing } = useGetListingById(listingId, {
    query: { enabled: listingId > 0, refetchOnMount: "always" },
  });
  const { data: rawCategories } = useGetCategories();
  const categories = rawCategories ?? [];
  const updateMutation = useUpdateListing();
  const queryClient = useQueryClient();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [condition, setCondition] = useState<CreateListingRequestCondition | "">(
    CreateListingRequestCondition.good
  );
  const [city, setCity] = useState("");
  const [existingImages, setExistingImages] = useState<string[]>([]);
  const [newImages, setNewImages] = useState<string[]>([]);
  const [priceType, setPriceType] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showCities, setShowCities] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const scaleAnims = useRef<Animated.Value[]>([]).current;
  const initializedRef = useRef<number | null>(null);

  const NO_CONDITION_CATEGORIES = ["Jobs", "Services", "Other"];
  const PRICE_TYPE_CATEGORIES = ["Jobs", "Services"];
  const FOOD_PRICE_CATEGORIES = ["Food"];
  const selectedCategoryName = categories.find((c) => c.id === categoryId)?.name ?? "";
  const conditionRequired = categoryId !== null && !NO_CONDITION_CATEGORIES.includes(selectedCategoryName);
  const showPriceType = categoryId !== null && PRICE_TYPE_CATEGORIES.includes(selectedCategoryName);
  const showFoodPrice = categoryId !== null && FOOD_PRICE_CATEGORIES.includes(selectedCategoryName);

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const initialized = initializedRef.current === listingId;

  useEffect(() => {
    if (listing && user && initializedRef.current !== listingId) {
      if (user.id !== listing.seller?.id) {
        Alert.alert("Unauthorized", "You can only edit your own listings", [
          { text: "OK", onPress: () => router.back() },
        ]);
        return;
      }
      setTitle(listing.title);
      setDescription(listing.description);
      setPrice(listing.price.toString());
      setCategoryId(listing.categoryId);
      setCondition(listing.condition ? listing.condition as CreateListingRequestCondition : "");
      setCity(listing.city);
      setPriceType((listing as any).priceType || null);
      setExistingImages(listing.images ?? []);
      setNewImages([]);
      initializedRef.current = listingId;
    }
  }, [listing, user, listingId]);

  const pickImages = async () => {
    const total = existingImages.length + newImages.length;
    if (total >= 5) {
      Alert.alert("Limit Reached", "Maximum 5 photos allowed");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      quality: 0.7,
      selectionLimit: 5 - total,
    });
    if (!result.canceled) {
      setNewImages((prev) => [...prev, ...result.assets.map((a) => a.uri)].slice(0, 5 - existingImages.length));
    }
  };

  const removeExistingImage = (index: number) => {
    setExistingImages((prev) => prev.filter((_, i) => i !== index));
    setDragIndex(null);
  };

  const removeNewImage = (index: number) => {
    setNewImages((prev) => prev.filter((_, i) => i !== index));
    setDragIndex(null);
  };

  const getScaleAnim = (index: number) => {
    if (!scaleAnims[index]) {
      scaleAnims[index] = new Animated.Value(1);
    }
    return scaleAnims[index];
  };

  const handleLongPress = (index: number) => {
    if (allDisplayImages.length <= 1) return;
    setDragIndex(index);
    Animated.spring(getScaleAnim(index), {
      toValue: 1.15,
      useNativeDriver: true,
      friction: 6,
    }).start();
  };

  const handleDrop = (targetIndex: number) => {
    if (dragIndex === null || dragIndex === targetIndex) {
      if (dragIndex !== null) {
        Animated.spring(getScaleAnim(dragIndex), {
          toValue: 1,
          useNativeDriver: true,
          friction: 6,
        }).start();
      }
      setDragIndex(null);
      return;
    }
    Animated.spring(getScaleAnim(dragIndex), {
      toValue: 1,
      useNativeDriver: true,
      friction: 6,
    }).start();
    const all = [
      ...existingImages.map((uri) => ({ uri, type: "existing" as const })),
      ...newImages.map((uri) => ({ uri, type: "new" as const })),
    ];
    if (targetIndex < 0 || targetIndex >= all.length) {
      setDragIndex(null);
      return;
    }
    const moved = all[dragIndex];
    all.splice(dragIndex, 1);
    all.splice(targetIndex, 0, moved);
    setExistingImages(all.filter((i) => i.type === "existing").map((i) => i.uri));
    setNewImages(all.filter((i) => i.type === "new").map((i) => i.uri));
    setDragIndex(null);
  };

  const cancelDrag = () => {
    if (dragIndex !== null) {
      Animated.spring(getScaleAnim(dragIndex), {
        toValue: 1,
        useNativeDriver: true,
        friction: 6,
      }).start();
    }
    setDragIndex(null);
  };

  const resizeImage = async (uri: string): Promise<string> => {
    if (uri.startsWith("data:")) return uri;
    try {
      const { manipulateAsync, SaveFormat } = await import("expo-image-manipulator");
      const result = await manipulateAsync(
        uri,
        [{ resize: { width: 1000 } }],
        { compress: 0.7, format: SaveFormat.JPEG }
      );
      return result.uri;
    } catch {
      return uri;
    }
  };

  const convertToBase64 = async (uri: string): Promise<string> => {
    const optimizedUri = await resizeImage(uri);
    if (optimizedUri.startsWith("data:")) return optimizedUri.split(",")[1];
    const response = await fetch(optimizedUri);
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

  const handleSave = async () => {
    if (!title || !description || !price || !categoryId || !city) {
      Alert.alert("Missing Fields", "Please fill in all required fields");
      return;
    }

    setLoading(true);
    try {
      const uploadedMap = new Map<string, string>();
      for (const uri of newImages) {
        const base64 = await convertToBase64(uri);
        const result = await uploadListingImage({
          imageBase64: base64,
          fileName: `listing_${Date.now()}.jpg`,
        });
        uploadedMap.set(uri, result.url);
      }

      const displayOrder = [
        ...existingImages.map((uri) => ({ uri, type: "existing" as const })),
        ...newImages.map((uri) => ({ uri, type: "new" as const })),
      ];
      const allImages = displayOrder.map((img) =>
        img.type === "new" ? (uploadedMap.get(img.uri) || img.uri) : img.uri
      );

      await updateMutation.mutateAsync({
        id: listingId,
        data: {
          title,
          description,
          price: parseFloat(price),
          categoryId,
          condition: conditionRequired ? condition : (condition || null),
          city,
          images: allImages,
          priceType: (showPriceType || showFoodPrice) ? priceType : null,
        } as any,
      });

      await queryClient.invalidateQueries({ queryKey: [`/api/listings/${listingId}`] });
      await queryClient.invalidateQueries({ queryKey: ["/api/listings"] });

      Alert.alert("Success", "Listing updated successfully", [
        { text: "OK", onPress: () => router.back() },
      ]);
    } catch (e: unknown) {
      const errorMessage = e instanceof Error ? e.message : "Failed to update listing";
      Alert.alert("Error", errorMessage);
    } finally {
      setLoading(false);
    }
  };

  if (loadingListing || !initialized) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  const allDisplayImages = [
    ...existingImages.map((uri) => ({ uri, type: "existing" as const })),
    ...newImages.map((uri) => ({ uri, type: "new" as const })),
  ];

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
        <Text style={styles.headerTitle}>Edit Listing</Text>
        <View style={{ width: 24 }} />
      </LinearGradient>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={{ paddingBottom: insets.bottom + webBottomInset + 100 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Pressable style={styles.imageSection} onPress={dragIndex !== null ? cancelDrag : undefined}>
          <Text style={styles.label}>Photos (up to 5)</Text>
          {allDisplayImages.length > 1 && (
            <Text style={styles.reorderHint}>
              {dragIndex !== null ? "Tap an image to place it there" : "Long press an image to reorder"}
            </Text>
          )}
          <View style={styles.imageGrid}>
            <Pressable style={styles.addImageButton} onPress={pickImages}>
              <Feather name="camera" size={24} color={colors.primary} />
              <Text style={styles.addImageText}>Add Photos</Text>
            </Pressable>
            {allDisplayImages.map((img, index) => {
              const isDragging = dragIndex === index;
              const isDropTarget = dragIndex !== null && dragIndex !== index;
              return (
                <Pressable
                  key={`${img.type}-${index}`}
                  onLongPress={() => handleLongPress(index)}
                  onPress={() => {
                    if (dragIndex !== null) {
                      handleDrop(index);
                    }
                  }}
                  delayLongPress={300}
                >
                  <Animated.View style={[
                    styles.imageThumb,
                    isDragging && styles.imageThumbDragging,
                    isDropTarget && styles.imageThumbDropTarget,
                    { transform: [{ scale: getScaleAnim(index) }] },
                  ]}>
                    <Image source={{ uri: img.uri }} style={[styles.thumbImage, isDragging && { opacity: 0.85 }]} contentFit="cover" transition={200} />
                    <View style={[styles.positionBadge, index === 0 && styles.positionBadgeFirst]}>
                      <Text style={styles.positionBadgeText}>{index + 1}</Text>
                    </View>
                    {!isDragging && (
                      <Pressable
                        style={styles.removeImage}
                        onPress={() => {
                          if (img.type === "existing") {
                            const existingIdx = existingImages.indexOf(img.uri);
                            if (existingIdx >= 0) removeExistingImage(existingIdx);
                          } else {
                            const newIdx = newImages.indexOf(img.uri);
                            if (newIdx >= 0) removeNewImage(newIdx);
                          }
                        }}
                      >
                        <Feather name="x" size={14} color={colors.white} />
                      </Pressable>
                    )}
                    {isDragging && (
                      <View style={styles.dragOverlay}>
                        <Feather name="move" size={20} color={colors.white} />
                      </View>
                    )}
                  </Animated.View>
                </Pressable>
              );
            })}
          </View>
        </Pressable>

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
            {showFoodPrice && (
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
          style={[styles.saveButton, loading && styles.saveButtonDisabled]}
          onPress={handleSave}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color={colors.background} />
          ) : (
            <Text style={styles.saveButtonText}>Save Changes</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const createStyles = (c: ColorPalette, isDark: boolean) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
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
    gap: 8,
  },
  imageGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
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
    backgroundColor: c.border,
  },
  imageThumbDragging: {
    borderWidth: 2,
    borderColor: c.accent,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
    zIndex: 10,
  },
  imageThumbDropTarget: {
    borderWidth: 2,
    borderColor: c.accent,
    borderStyle: "dashed" as const,
    opacity: 0.7,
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
  dragOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(74,159,160,0.35)",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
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
  reorderHint: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
    marginTop: -2,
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
    backgroundColor: c.surfaceLight,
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
    maxHeight: 250,
  },
  cityItem: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  cityItemActive: {
    backgroundColor: c.accentMuted,
  },
  cityText: {
    fontSize: 14,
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
  saveButton: {
    backgroundColor: c.accent,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: "center",
  },
  saveButtonDisabled: {
    opacity: 0.7,
  },
  saveButtonText: {
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    color: c.white,
  },
});
