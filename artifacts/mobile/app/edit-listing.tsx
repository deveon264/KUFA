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
  useUploadListingImage,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import {
  CONDITION_LABELS,
  NAMIBIAN_CITIES,
  getConditionsForCategory,
  LOST_AND_FOUND_CATEGORY,
} from "@/constants/categories";
import DraggableImageGrid from "@/components/DraggableImageGrid";
import PhotoAdjustModal, { type PendingAsset } from "@/components/PhotoAdjustModal";
import { NumericDoneAccessory, NUMERIC_ACCESSORY_ID } from "@/components/NumericDoneAccessory";
import { resolveImageUri } from "@/lib/imageUrl";

type ImageItem = { uri: string; source: "existing" | "new" };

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
  const uploadImageMutation = useUploadListingImage();
  const queryClient = useQueryClient();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [condition, setCondition] = useState<CreateListingRequestCondition | "">(
    CreateListingRequestCondition.good
  );
  const [city, setCity] = useState("");
  const [imageItems, setImageItems] = useState<ImageItem[]>([]);
  const [pendingAssets, setPendingAssets] = useState<PendingAsset[]>([]);
  const [priceType, setPriceType] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showCities, setShowCities] = useState(false);
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const initializedRef = useRef<number | null>(null);

  const PRICE_TYPE_CATEGORIES = ["Jobs", "Services"];
  const FOOD_PRICE_CATEGORIES = ["Food"];
  const selectedCategoryName = categories.find((c) => c.id === categoryId)?.name ?? "";
  const isLostAndFound = selectedCategoryName === LOST_AND_FOUND_CATEGORY;
  const allowedConditions = getConditionsForCategory(selectedCategoryName);
  const conditionRequired = categoryId !== null && allowedConditions.length > 0;
  const showPriceType = categoryId !== null && PRICE_TYPE_CATEGORIES.includes(selectedCategoryName);
  const showFoodPrice = categoryId !== null && FOOD_PRICE_CATEGORIES.includes(selectedCategoryName);

  // After hydration, drop any condition value that isn't part of the
  // category's allowed set so a hidden stale chip can't be submitted.
  // This covers both fresh category switches and the round-trip case
  // (Electronics → Food → Electronics) where remembering the previous
  // category alone would let an invisible value persist. Detail screens
  // still render legacy values via CONDITION_LABELS, so existing rows
  // continue to display correctly there.
  React.useEffect(() => {
    const isInitialized = initializedRef.current === listingId;
    if (!isInitialized) return;
    if (
      categoryId !== null &&
      condition &&
      !allowedConditions.includes(condition)
    ) {
      setCondition("");
    }
  }, [categoryId, condition, allowedConditions, listingId]);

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
      setPrice(listing.price != null ? listing.price.toString() : "");
      setCategoryId(listing.categoryId);
      setCondition(listing.condition ? listing.condition as CreateListingRequestCondition : "");
      setCity(listing.city);
      setPriceType((listing as any).priceType || null);
      setImageItems((listing.images ?? []).map((uri) => ({ uri, source: "existing" as const })));
      initializedRef.current = listingId;
    }
  }, [listing, user, listingId]);

  const pickImages = async () => {
    const total = imageItems.length;
    if (total >= 5) {
      Alert.alert("Limit Reached", "Maximum 5 photos allowed");
      return;
    }
    const remaining = 5 - total;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      quality: 0.7,
      selectionLimit: remaining,
    });
    if (!result.canceled && result.assets.length > 0) {
      const assets = result.assets.slice(0, remaining);
      setPendingAssets(
        assets.map((a) => ({ uri: a.uri, imgW: a.width, imgH: a.height }))
      );
    }
  };

  const handleAdjustComplete = (editedUris: string[]) => {
    setImageItems((prev) =>
      [...prev, ...editedUris.map((uri) => ({ uri, source: "new" as const }))].slice(0, 5)
    );
    setPendingAssets([]);
  };

  const handleAdjustCancel = () => {
    setPendingAssets([]);
  };

  const reorderImages = (fromIndex: number, toIndex: number) => {
    setImageItems((prev) => {
      if (
        fromIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex < 0 ||
        toIndex >= prev.length ||
        fromIndex === toIndex
      ) {
        return prev;
      }
      const next = [...prev];
      const [item] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, item);
      return next;
    });
  };

  const handleRemoveImage = (index: number) => {
    setImageItems((prev) => prev.filter((_, i) => i !== index));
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

  const buildImagePart = async (uri: string): Promise<Blob> => {
    const optimizedUri = await resizeImage(uri);
    if (optimizedUri.startsWith("data:")) {
      const response = await fetch(optimizedUri);
      return await response.blob();
    }
    return {
      uri: optimizedUri,
      name: "listing.jpg",
      type: "image/jpeg",
    } as unknown as Blob;
  };

  const handleSave = async () => {
    if (!title || !description || (!isLostAndFound && !price) || !categoryId || !city) {
      Alert.alert("Missing Fields", "Please fill in all required fields");
      return;
    }

    setLoading(true);
    try {
      const uploadedMap = new Map<string, string>();
      for (const item of imageItems) {
        if (item.source !== "new") continue;
        const image = await buildImagePart(item.uri);
        const result = await uploadImageMutation.mutateAsync({
          data: { image, fileName: `listing_${Date.now()}.jpg` },
        });
        uploadedMap.set(item.uri, result.url);
      }

      const allImages = imageItems.map((item) =>
        item.source === "new" ? (uploadedMap.get(item.uri) || item.uri) : item.uri
      );

      await updateMutation.mutateAsync({
        id: listingId,
        data: {
          title,
          description,
          price: isLostAndFound || !price ? null : parseFloat(price),
          categoryId,
          condition: conditionRequired ? condition : (condition || null),
          city,
          images: allImages,
          priceType: (showPriceType || showFoodPrice) ? priceType : null,
        } as any,
      });

      await queryClient.refetchQueries({ queryKey: [`/api/listings/${listingId}`], type: "all" });
      await queryClient.refetchQueries({ queryKey: ["/api/listings"], type: "all" });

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
        <ActivityIndicator size="large" color="#F49B4D" />
      </View>
    );
  }

  const allDisplayImages = imageItems.map((item) => ({
    uri: resolveImageUri(item.uri) ?? item.uri,
    type: item.source,
  }));

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient}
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
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        scrollEnabled={!isDraggingImage}
      >
        <View style={styles.imageSection}>
          <Text style={styles.label}>Photos (up to 5)</Text>
          <DraggableImageGrid
            images={allDisplayImages}
            onReorder={reorderImages}
            onRemove={(index) => handleRemoveImage(index)}
            onAddPhotos={pickImages}
            onDragStateChange={setIsDraggingImage}
            isDark={isDark}
          />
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

          {!isLostAndFound && (
          <View style={styles.inputGroup}>
            <Text style={styles.label}>Price (N$) *</Text>
            <TextInput
              style={styles.input}
              value={price}
              onChangeText={setPrice}
              placeholder="0.00"
              placeholderTextColor={colors.textMuted}
              keyboardType="numeric"
              inputAccessoryViewID={NUMERIC_ACCESSORY_ID}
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
          )}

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

          {allowedConditions.length > 0 && (
            <View style={styles.inputGroup}>
              <Text style={styles.label}>Condition{conditionRequired ? " *" : " (optional)"}</Text>
              <View style={styles.chipRow}>
                {allowedConditions.map((key) => (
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
                      {CONDITION_LABELS[key] ?? key}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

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

      <PhotoAdjustModal
        assets={pendingAssets}
        startIndex={imageItems.length}
        onComplete={handleAdjustComplete}
        onCancel={handleAdjustCancel}
      />
      <NumericDoneAccessory />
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
