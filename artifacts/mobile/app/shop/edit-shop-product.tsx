import React, { useEffect, useMemo, useState } from "react";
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
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import {
  UpdateShopProductRequestCondition,
  UpdateShopProductRequestStatus,
  useDeleteShopProduct,
  useGetCategories,
  useGetShopProductById,
  useUpdateShopProduct,
  useUploadShopProductImage,
} from "@workspace/api-client-react";
import { UpdateShopProductBody } from "@workspace/api-zod";
import { useQueryClient } from "@tanstack/react-query";

import type { ColorPalette } from "@/constants/colors";
import { useColors, useTheme } from "@/context/ThemeContext";
import {
  CONDITION_LABELS,
  NAMIBIAN_CITIES,
  getConditionsForCategory,
} from "@/constants/categories";
import PhotoAdjustModal, {
  type PendingAsset,
} from "@/components/PhotoAdjustModal";
import { NumericDoneAccessory, NUMERIC_ACCESSORY_ID } from "@/components/NumericDoneAccessory";
import { resolveImageUri } from "@/lib/imageUrl";

const STATUS_OPTIONS = [
  { key: UpdateShopProductRequestStatus.draft, label: "Draft" },
  { key: UpdateShopProductRequestStatus.active, label: "Active" },
  { key: UpdateShopProductRequestStatus.paused, label: "Paused" },
  { key: UpdateShopProductRequestStatus.sold_out, label: "Sold out" },
] as const;

/**
 * Edits an existing shop product. The form is pre-filled from
 * `GET /api/shop-products/:id` and submits a partial PATCH containing only
 * the fields that changed. Includes a destructive Delete action gated by a
 * confirm prompt.
 */
export default function EditShopProductScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = React.useMemo(
    () => createStyles(colors, isDark),
    [colors, isDark],
  );
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Number(params.id);

  const { data: categories = [] } = useGetCategories();
  const productQuery = useGetShopProductById(id, {
    query: { enabled: Number.isFinite(id) && id > 0 },
  });
  const updateMutation = useUpdateShopProduct();
  const uploadMutation = useUploadShopProductImage();
  const deleteMutation = useDeleteShopProduct();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [condition, setCondition] = useState<
    UpdateShopProductRequestCondition | ""
  >("");
  const [city, setCity] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [status, setStatus] = useState<UpdateShopProductRequestStatus>(
    UpdateShopProductRequestStatus.draft,
  );
  const [showCities, setShowCities] = useState(false);
  const [pendingAssets, setPendingAssets] = useState<PendingAsset[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  // Snapshot of the original status so we can detect a transition
  // *into* `sold_out` and require an explicit confirmation. Stays in sync
  // with the last successful save so reopening the screen after a save uses
  // the new baseline.
  const [originalStatus, setOriginalStatus] =
    useState<UpdateShopProductRequestStatus>(
      UpdateShopProductRequestStatus.draft,
    );

  const product = productQuery.data;

  const selectedCategoryName =
    categories.find((c) => c.id === categoryId)?.name ?? "";
  const allowedConditions = getConditionsForCategory(selectedCategoryName);

  // After hydration, drop any condition value that isn't part of the
  // category's allowed set so a hidden stale chip can't be submitted.
  // This also handles the round-trip case (Electronics → Food →
  // Electronics) where remembering only the previous category would let
  // an invisible value persist. The shop detail screen still renders
  // legacy values via CONDITION_LABELS, so existing rows keep displaying
  // correctly there.
  React.useEffect(() => {
    if (!hydrated) return;
    if (
      categoryId !== null &&
      condition &&
      !allowedConditions.includes(condition)
    ) {
      setCondition("");
    }
  }, [categoryId, condition, allowedConditions, hydrated]);

  // One-shot hydration from the server payload. Subsequent refetches are
  // ignored so they don't clobber unsaved edits.
  useEffect(() => {
    if (!product || hydrated) return;
    setTitle(product.title);
    setDescription(product.description);
    setPrice(String(product.price));
    setCategoryId(product.categoryId);
    setCondition(
      (product.condition as UpdateShopProductRequestCondition | null) ?? "",
    );
    setCity(product.city ?? "");
    setContactPhone(product.contactPhone ?? "");
    setImages(product.images ?? []);
    setStatus(product.status as UpdateShopProductRequestStatus);
    setOriginalStatus(product.status as UpdateShopProductRequestStatus);
    setHydrated(true);
  }, [product, hydrated]);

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

  // Top-level save handler. Validates the form, then either saves
  // immediately or — when the product is being newly transitioned to
  // `sold_out` — confirms the destructive intent first. Marking sold_out
  // hides the product from the public catalog (Phase 4) and is meant as
  // an explicit "this SKU is gone" gesture, so we want a deliberate tap
  // before we send the PATCH.
  const handleSubmit = () => {
    if (!product) return;
    if (!title.trim() || !description.trim() || !price || !categoryId || !city) {
      Alert.alert(
        "Missing Fields",
        "Title, description, price, category, and city are required.",
      );
      return;
    }
    const priceNum = parseFloat(price);
    if (Number.isNaN(priceNum) || priceNum < 0) {
      Alert.alert("Invalid Price", "Please enter a valid price.");
      return;
    }
    // Snapshot validated values so the save closure below benefits from
    // TS narrowing (categoryId is `number | null` until the guard above).
    const validatedCategoryId = categoryId;
    const validatedProduct = product;

    const performSave = async () => {
      setSubmitting(true);
      try {
        // Upload only the local-file images; remote URLs (already-hosted
        // images that survived the edit) are passed through unchanged.
        const finalImageUrls: string[] = [];
        for (let i = 0; i < images.length; i += 1) {
          const uri = images[i];
          const isAlreadyHosted =
            uri.startsWith("http://") ||
            uri.startsWith("https://") ||
            uri.startsWith("/api/");
          if (isAlreadyHosted) {
            finalImageUrls.push(uri);
          } else {
            const blob = await buildImagePart(uri);
            const result = await uploadMutation.mutateAsync({
              // Scope the approval check to the product's own shop so editing a
              // product on a non-most-recent shop still uploads correctly
              // (Task #256/#264).
              params: { shopId: validatedProduct.shopId },
              data: {
                image: blob,
                fileName: `shop_product_${validatedProduct.id}_${Date.now()}_${i}.jpg`,
              },
            });
            finalImageUrls.push(result.url);
          }
        }

        // Validate the PATCH payload against the shared zod schema generated
        // from the OpenAPI spec so client and server reject the same shapes.
        const payload = {
          title: title.trim(),
          description: description.trim(),
          price: priceNum,
          categoryId: validatedCategoryId,
          condition: condition || null,
          city,
          contactPhone: contactPhone.trim(),
          images: finalImageUrls,
          status,
        };
        const parsed = UpdateShopProductBody.safeParse(payload);
        if (!parsed.success) {
          Alert.alert(
            "Invalid Product",
            parsed.error.issues[0]?.message ??
              "Please check the form and try again.",
          );
          return;
        }

        await updateMutation.mutateAsync({
          id: validatedProduct.id,
          data: parsed.data,
        });

        await queryClient.invalidateQueries({
          queryKey: ["/api/shop-products"],
        });
        await queryClient.invalidateQueries({
          queryKey: [`/api/shop-products/${validatedProduct.id}`],
        });
        // Adopt the just-saved status as the new baseline so a second save
        // without changing status doesn't re-prompt.
        setOriginalStatus(status);
        router.back();
      } catch (e: unknown) {
        const errorMessage =
          e instanceof Error ? e.message : "Failed to update product";
        Alert.alert("Error", errorMessage);
      } finally {
        setSubmitting(false);
      }
    };

    const isNewSoldOut =
      status === UpdateShopProductRequestStatus.sold_out &&
      originalStatus !== UpdateShopProductRequestStatus.sold_out;

    if (isNewSoldOut) {
      Alert.alert(
        "Mark as sold out?",
        "Sold-out products are hidden from your shop until you set them back to active. You can change this any time.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Mark sold out",
            style: "destructive",
            onPress: () => {
              void performSave();
            },
          },
        ],
      );
      return;
    }

    void performSave();
  };

  const handleDelete = () => {
    if (!product) return;
    Alert.alert(
      "Delete product?",
      "This permanently removes the product from your shop. It can't be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteMutation.mutateAsync({ id: product.id });
              await queryClient.invalidateQueries({
                queryKey: ["/api/shop-products"],
              });
              router.back();
            } catch (e: unknown) {
              const msg =
                e instanceof Error ? e.message : "Failed to delete product";
              Alert.alert("Error", msg);
            }
          },
        },
      ],
    );
  };

  if (productQuery.isLoading && !product) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (productQuery.isError || !product) {
    return (
      <View style={[styles.container, styles.center, { padding: 24 }]}>
        <Text style={styles.emptyText}>
          We couldn't load this product.
        </Text>
        <Pressable style={styles.primaryBtn} onPress={() => router.back()}>
          <Text style={styles.primaryBtnText}>Go back</Text>
        </Pressable>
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
        <Text style={styles.headerTitle}>Edit Product</Text>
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
            {images.map((uri, index) => {
              const display = resolveImageUri(uri) ?? uri;
              return (
                <View key={`${index}-${uri}`} style={styles.imageThumb}>
                  <Image
                    source={{ uri: display }}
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
              );
            })}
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
                          : (key as UpdateShopProductRequestCondition),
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
            <View style={styles.chipRow}>
              {STATUS_OPTIONS.map((s) => (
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

          <Pressable
            style={[styles.deleteButton]}
            onPress={handleDelete}
            disabled={deleteMutation.isPending}
          >
            {deleteMutation.isPending ? (
              <ActivityIndicator color={colors.error} />
            ) : (
              <>
                <Feather name="trash-2" size={16} color={colors.error} />
                <Text style={styles.deleteButtonText}>Delete product</Text>
              </>
            )}
          </Pressable>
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
            <Text style={styles.postButtonText}>Save changes</Text>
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
    deleteButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 12,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.error,
      backgroundColor: "transparent",
      marginTop: 12,
    },
    deleteButtonText: {
      color: c.error,
      fontFamily: "Inter_600SemiBold",
      fontSize: 14,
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
