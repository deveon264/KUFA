import React, { useState } from "react";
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
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { useGetCategories, useCreateListing, CreateListingRequestCondition, useUploadListingImage } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { useNotificationPermission } from "@/context/NotificationPermissionContext";
import {
  CONDITION_LABELS,
  NAMIBIAN_CITIES,
  getConditionsForCategory,
  LOST_AND_FOUND_CATEGORY,
} from "@/constants/categories";
import PhotoAdjustModal, { type PendingAsset } from "@/components/PhotoAdjustModal";
import { NumericDoneAccessory, NUMERIC_ACCESSORY_ID } from "@/components/NumericDoneAccessory";

export default function PostScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const { triggerContextualPrompt } = useNotificationPermission();
  const queryClient = useQueryClient();
  const { data: rawCategories } = useGetCategories();
  const categories = rawCategories ?? [];
  const createListingMutation = useCreateListing();
  const uploadImageMutation = useUploadListingImage();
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
  const [pendingAssets, setPendingAssets] = useState<PendingAsset[]>([]);

  const PRICE_TYPE_CATEGORIES = ["Jobs", "Services"];
  const WEIGHT_PRICE_CATEGORIES = ["Food"];
  const selectedCategoryName = categories.find((c) => c.id === categoryId)?.name ?? "";
  const isLostAndFound = selectedCategoryName === LOST_AND_FOUND_CATEGORY;
  const allowedConditions = getConditionsForCategory(selectedCategoryName);
  const conditionRequired = categoryId !== null && allowedConditions.length > 0;
  const showPriceType = categoryId !== null && PRICE_TYPE_CATEGORIES.includes(selectedCategoryName);
  const showWeightPrice = categoryId !== null && WEIGHT_PRICE_CATEGORIES.includes(selectedCategoryName);

  // Reset condition when the category changes and the current value is no
  // longer in the allowed set, so the user can't submit a stale chip that
  // isn't visible anymore (e.g. picked "Good", then switched to Food).
  React.useEffect(() => {
    if (
      categoryId !== null &&
      condition &&
      !allowedConditions.includes(condition)
    ) {
      setCondition("");
    }
  }, [categoryId, condition, allowedConditions]);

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
      setPendingAssets(
        assets.map((a) => ({ uri: a.uri, imgW: a.width, imgH: a.height }))
      );
    }
  };

  const handleAdjustComplete = (editedUris: string[]) => {
    setImages((prev) => [...prev, ...editedUris].slice(0, 5));
    setPendingAssets([]);
  };

  const handleAdjustCancel = () => {
    setPendingAssets([]);
  };

  const removeImage = (index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  };

  const buildImagePart = async (uri: string): Promise<Blob> => {
    if (uri.startsWith("data:")) {
      const response = await fetch(uri);
      return await response.blob();
    }
    return {
      uri,
      name: "listing.jpg",
      type: "image/jpeg",
    } as unknown as Blob;
  };

  const handleSubmit = async () => {
    if (!title || !description || (!isLostAndFound && !price) || !categoryId || !city) {
      Alert.alert("Missing Fields", "Please fill in all required fields");
      return;
    }
    if (conditionRequired && !condition) {
      Alert.alert("Missing Fields", "Please select a condition for this listing");
      return;
    }

    setLoading(true);
    try {
      const uploadResults = await Promise.all(
        images.map(async (uri, i) => {
          const image = await buildImagePart(uri);
          return uploadImageMutation.mutateAsync({
            data: { image, fileName: `listing_${Date.now()}_${i}.jpg` },
          });
        }),
      );
      const uploadedUrls = uploadResults.map((r) => r.url);

      await createListingMutation.mutateAsync({
        data: {
          title,
          description,
          price: isLostAndFound || !price ? null : parseFloat(price),
          categoryId,
          condition: condition || null,
          city,
          images: uploadedUrls,
          priceType: (showPriceType || showWeightPrice) ? priceType : null,
        } as any,
      });
      await queryClient.invalidateQueries({ queryKey: ["/api/listings"] });
      // High-intent "aha" moment: the user has just published a listing,
      // so the value of "get notified when someone replies" is concrete.
      // The trigger is gated/cooldown-checked inside the context, so this
      // is safe to call on every successful post — it only fires once
      // per install.
      void triggerContextualPrompt("firstListing");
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
          colors={colors.gradient}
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
              colors={colors.gradient}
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
        colors={colors.gradient}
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
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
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

      <PhotoAdjustModal
        assets={pendingAssets}
        startIndex={images.length}
        onComplete={handleAdjustComplete}
        onCancel={handleAdjustCancel}
      />
      <NumericDoneAccessory />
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
});
