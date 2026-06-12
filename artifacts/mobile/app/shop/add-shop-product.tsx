import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import {
  CreateShopProductRequestCondition,
  CreateShopProductRequestStatus,
  useCreateShopProduct,
  useGetCategories,
  useUploadShopProductImage,
} from "@workspace/api-client-react";
import { CreateShopProductBody } from "@workspace/api-zod";
import { useQueryClient } from "@tanstack/react-query";

import type { ColorPalette } from "@/constants/colors";
import { useColors, useTheme } from "@/context/ThemeContext";
import { useShop } from "@/context/ShopContext";
import {
  CONDITION_LABELS,
  NAMIBIAN_CITIES,
  getConditionsForCategory,
} from "@/constants/categories";
import PhotoAdjustModal, {
  type PendingAsset,
} from "@/components/PhotoAdjustModal";
import { NumericDoneAccessory, NUMERIC_ACCESSORY_ID } from "@/components/NumericDoneAccessory";

/**
 * Form to create a new shop product. Mirrors the post-listing form but
 * targets `/api/shop-products` and supports the `status` field (draft vs.
 * active). Drafts are the default so a hesitant seller can save progress
 * without going live.
 */
export default function AddShopProductScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(
    () => createStyles(colors, isDark),
    [colors, isDark],
  );
  const insets = useSafeAreaInsets();
  const { shop } = useShop();
  const queryClient = useQueryClient();

  const { data: categories = [] } = useGetCategories();
  const createMutation = useCreateShopProduct();
  const uploadMutation = useUploadShopProductImage();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [condition, setCondition] = useState<
    CreateShopProductRequestCondition | ""
  >(CreateShopProductRequestCondition.good);
  const [city, setCity] = useState(shop?.city ?? "");
  const [contactPhone, setContactPhone] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [status, setStatus] = useState<CreateShopProductRequestStatus>(
    CreateShopProductRequestStatus.draft,
  );
  const [showCities, setShowCities] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingAssets, setPendingAssets] = useState<PendingAsset[]>([]);

  const selectedCategoryName =
    categories.find((c) => c.id === categoryId)?.name ?? "";
  const allowedConditions = getConditionsForCategory(selectedCategoryName);

  // Reset condition when the selected category no longer permits the
  // current chip — e.g. the seller picked "Good", then switched to a Food
  // category that only exposes Fresh/Frozen/Warm/Cold.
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

  // No-shop guard. The Phase 2 status screen handles non-approved states.
  if (!shop || shop.status !== "approved") {
    return (
      <View style={[styles.container, styles.center, { padding: 24 }]}>
        <Text style={styles.emptyText}>
          You need an approved shop to add products.
        </Text>
        <Pressable
          style={styles.primaryBtn}
          onPress={() => router.replace("/shop/onboarding")}
        >
          <Text style={styles.primaryBtnText}>Go to shop</Text>
        </Pressable>
      </View>
    );
  }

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
        assets.map((a) => ({ uri: a.uri, imgW: a.width, imgH: a.height })),
      );
    }
  };

  const handleAdjustComplete = (editedUris: string[]) => {
    setImages((prev) => [...prev, ...editedUris].slice(0, 5));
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
      name: "product.jpg",
      type: "image/jpeg",
    } as unknown as Blob;
  };

  const handleSubmit = async () => {
    if (!title.trim() || !description.trim() || !price || !categoryId || !city) {
      Alert.alert(
        "Missing Fields",
        "Title, description, price, category, and city are required.",
      );
      return;
    }
    if (!contactPhone.trim()) {
      Alert.alert(
        "Missing Phone",
        "Please add a contact phone for buyers to reach you.",
      );
      return;
    }
    const priceNum = parseFloat(price);
    if (Number.isNaN(priceNum) || priceNum < 0) {
      Alert.alert("Invalid Price", "Please enter a valid price.");
      return;
    }

    // Scope every product write to the shop being managed (Task #256/#264).
    // `shop` is guaranteed approved past the guard above, so its id is the
    // storefront the owner is adding to — never their most-recent shop.
    const scopedParams = { shopId: shop.id };

    setSubmitting(true);
    try {
      const uploadResults = await Promise.all(
        images.map(async (uri, i) => {
          const image = await buildImagePart(uri);
          return uploadMutation.mutateAsync({
            params: scopedParams,
            data: {
              image,
              fileName: `shop_product_${Date.now()}_${i}.jpg`,
            },
          });
        }),
      );
      const uploadedUrls = uploadResults.map((r) => r.url);

      // Validate the payload against the shared zod schema generated from the
      // OpenAPI spec so the client refuses to send anything the server would
      // reject. This keeps client/server validation in lock-step and surfaces
      // contract drift loudly instead of as a generic 400 from the API.
      const payload = {
        title: title.trim(),
        description: description.trim(),
        price: priceNum,
        categoryId,
        condition: condition || null,
        city,
        contactPhone: contactPhone.trim(),
        images: uploadedUrls,
        status,
      };
      const parsed = CreateShopProductBody.safeParse(payload);
      if (!parsed.success) {
        Alert.alert(
          "Invalid Product",
          parsed.error.issues[0]?.message ?? "Please check the form and try again.",
        );
        return;
      }

      await createMutation.mutateAsync({ params: scopedParams, data: parsed.data });

      // Refresh dashboard counts and the manage-products list.
      await queryClient.invalidateQueries({
        queryKey: ["/api/shop-products"],
      });

      router.back();
    } catch (e: unknown) {
      const errorMessage =
        e instanceof Error ? e.message : "Failed to create product";
      Alert.alert("Error", errorMessage);
    } finally {
      setSubmitting(false);
    }
  };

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
        <Text style={styles.headerTitle}>Add Product</Text>
        <View style={{ width: 24 }} />
      </LinearGradient>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={{
          paddingBottom: insets.bottom + webBottomInset + 100,
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      >
        <View style={styles.imageSection}>
          <Text style={styles.label}>Photos (up to 5)</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.imageRow}
          >
            <Pressable style={styles.addImageButton} onPress={pickImages}>
              <Feather name="camera" size={24} color={colors.primary} />
              <Text style={styles.addImageText}>Add Photos</Text>
            </Pressable>
            {images.map((uri, index) => (
              <View key={index} style={styles.imageThumb}>
                <Image
                  source={{ uri }}
                  style={styles.thumbImage}
                  contentFit="cover"
                />
                <View style={styles.imageOrderBadge}>
                  <Text style={styles.imageOrderText}>{index + 1}</Text>
                </View>
                <Pressable
                  style={styles.removeImage}
                  onPress={() => removeImage(index)}
                >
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
              placeholder="Describe your product…"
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
              inputAccessoryViewID={NUMERIC_ACCESSORY_ID}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Category *</Text>
            <View style={styles.chipRow}>
              {categories.map((cat) => (
                <Pressable
                  key={cat.id}
                  style={[
                    styles.chip,
                    categoryId === cat.id && styles.chipActive,
                  ]}
                  onPress={() => setCategoryId(cat.id)}
                >
                  <Text
                    style={[
                      styles.chipText,
                      categoryId === cat.id && styles.chipTextActive,
                    ]}
                  >
                    {cat.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {allowedConditions.length > 0 && (
            <View style={styles.inputGroup}>
              <Text style={styles.label}>Condition (optional)</Text>
              <View style={styles.chipRow}>
                {allowedConditions.map((key) => (
                  <Pressable
                    key={key}
                    style={[styles.chip, condition === key && styles.chipActive]}
                    onPress={() =>
                      setCondition(
                        condition === key
                          ? ""
                          : (key as CreateShopProductRequestCondition),
                      )
                    }
                  >
                    <Text
                      style={[
                        styles.chipText,
                        condition === key && styles.chipTextActive,
                      ]}
                    >
                      {CONDITION_LABELS[key] ?? key}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Location *</Text>
            <Pressable
              style={styles.input}
              onPress={() => setShowCities(!showCities)}
            >
              <Text style={city ? styles.inputText : styles.placeholderText}>
                {city || "Select your city"}
              </Text>
            </Pressable>
            {showCities && (
              <View style={styles.cityList}>
                <ScrollView
                  nestedScrollEnabled
                  showsVerticalScrollIndicator
                  style={{ maxHeight: 250 }}
                >
                  {NAMIBIAN_CITIES.map((c) => (
                    <Pressable
                      key={c}
                      style={[
                        styles.cityItem,
                        city === c && styles.cityItemActive,
                      ]}
                      onPress={() => {
                        setCity(c);
                        setShowCities(false);
                      }}
                    >
                      <Text
                        style={[
                          styles.cityText,
                          city === c && styles.cityTextActive,
                        ]}
                      >
                        {c}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            )}
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Contact phone *</Text>
            <TextInput
              style={styles.input}
              value={contactPhone}
              onChangeText={setContactPhone}
              placeholder="e.g. +264 81 123 4567"
              placeholderTextColor={colors.textMuted}
              keyboardType="phone-pad"
              inputAccessoryViewID={NUMERIC_ACCESSORY_ID}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Status</Text>
            <Text style={styles.helperText}>
              Drafts are saved privately. Active products show on your shop
              page (Phase 4). Pause hides a product without deleting it.
            </Text>
            <View style={styles.chipRow}>
              {(
                [
                  { key: CreateShopProductRequestStatus.draft, label: "Save as draft" },
                  {
                    key: CreateShopProductRequestStatus.active,
                    label: "Publish",
                  },
                  {
                    key: CreateShopProductRequestStatus.paused,
                    label: "Pause",
                  },
                ] as const
              ).map((s) => (
                <Pressable
                  key={s.key}
                  style={[styles.chip, status === s.key && styles.chipActive]}
                  onPress={() => setStatus(s.key)}
                >
                  <Text
                    style={[
                      styles.chipText,
                      status === s.key && styles.chipTextActive,
                    ]}
                  >
                    {s.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      </ScrollView>

      <View
        style={[
          styles.bottomBar,
          { paddingBottom: insets.bottom + webBottomInset + 8 },
        ]}
      >
        <Pressable
          style={[styles.postButton, submitting && styles.postButtonDisabled]}
          onPress={handleSubmit}
          disabled={submitting}
        >
          {submitting ? (
            <ActivityIndicator color={colors.white} />
          ) : (
            <Text style={styles.postButtonText}>
              {status === CreateShopProductRequestStatus.draft
                ? "Save draft"
                : "Publish"}
            </Text>
          )}
        </Pressable>
      </View>

      <PhotoAdjustModal
        assets={pendingAssets}
        startIndex={images.length}
        onComplete={handleAdjustComplete}
        onCancel={() => setPendingAssets([])}
      />
      <NumericDoneAccessory />
    </View>
  );
}

const createStyles = (c: ColorPalette, isDark = false) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
    emptyText: { color: c.textMuted, fontFamily: "Inter_400Regular" },
    primaryBtn: {
      backgroundColor: c.primary,
      paddingVertical: 14,
      paddingHorizontal: 24,
      borderRadius: 12,
      alignItems: "center",
    },
    primaryBtnText: {
      color: c.white,
      fontFamily: "Inter_600SemiBold",
      fontSize: 16,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 12,
      backgroundColor: c.primary,
    },
    headerTitle: {
      fontSize: 20,
      fontFamily: "Inter_700Bold",
      color: c.white,
    },
    scroll: { flex: 1 },
    imageSection: { padding: 16, gap: 10 },
    imageRow: { gap: 10 },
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
    imageThumb: { width: 100, height: 100, borderRadius: 12, overflow: "hidden" },
    thumbImage: { width: "100%", height: "100%" },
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
    formSection: { padding: 16, gap: 18 },
    inputGroup: { gap: 6 },
    label: {
      fontSize: 13,
      fontFamily: "Inter_600SemiBold",
      color: isDark ? "#cecfcf" : c.textSecondary,
    },
    helperText: {
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      marginBottom: 4,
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
    textArea: { minHeight: 100 },
    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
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
    postButtonDisabled: { opacity: 0.7 },
    postButtonText: {
      fontSize: 16,
      fontFamily: "Inter_600SemiBold",
      color: c.white,
    },
  });
