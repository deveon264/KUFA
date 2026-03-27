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
import { useGetCategories, useCreateListing, CreateListingRequestCondition, uploadListingImage, getGetListingsQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";

import Colors from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { CONDITION_LABELS, NAMIBIAN_CITIES } from "@/constants/categories";

export default function PostScreen() {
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
  const [condition, setCondition] = useState<CreateListingRequestCondition>(CreateListingRequestCondition.good);
  const [city, setCity] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [priceType, setPriceType] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showCities, setShowCities] = useState(false);

  const NO_CONDITION_CATEGORIES = ["Jobs", "Services", "Other"];
  const PRICE_TYPE_CATEGORIES = ["Jobs", "Services"];
  const selectedCategoryName = categories.find((c) => c.id === categoryId)?.name ?? "";
  const showCondition = categoryId !== null && !NO_CONDITION_CATEGORIES.includes(selectedCategoryName);
  const showPriceType = categoryId !== null && PRICE_TYPE_CATEGORIES.includes(selectedCategoryName);

  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const pickImages = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      quality: 0.7,
      selectionLimit: 5,
    });

    if (!result.canceled) {
      const newImages = result.assets.map((a) => a.uri);
      setImages((prev) => [...prev, ...newImages].slice(0, 5));
    }
  };

  const removeImage = (index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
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

  const handleSubmit = async () => {
    if (!title || !description || !price || !categoryId || !city) {
      Alert.alert("Missing Fields", "Please fill in all required fields");
      return;
    }

    setLoading(true);
    try {
      const uploadedUrls: string[] = [];
      for (const uri of images) {
        const base64 = await convertToBase64(uri);
        const result = await uploadListingImage({ imageBase64: base64, fileName: `listing_${Date.now()}.jpg` });
        uploadedUrls.push(result.url);
      }

      await createListingMutation.mutateAsync({
        data: {
          title,
          description,
          price: parseFloat(price),
          categoryId,
          condition,
          city,
          images: uploadedUrls,
          priceType: showPriceType ? priceType : null,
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

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={Colors.dark.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.header, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()}>
          <Feather name="x" size={24} color={Colors.dark.white} />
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
              <Feather name="camera" size={24} color={Colors.dark.primary} />
              <Text style={styles.addImageText}>Add Photos</Text>
            </Pressable>
            {images.map((uri, index) => (
              <View key={index} style={styles.imageThumb}>
                <Image source={{ uri }} style={styles.thumbImage} contentFit="cover" />
                <Pressable style={styles.removeImage} onPress={() => removeImage(index)}>
                  <Feather name="x" size={14} color={Colors.dark.white} />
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
              placeholderTextColor={Colors.dark.textMuted}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Description *</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              value={description}
              onChangeText={setDescription}
              placeholder="Describe your item..."
              placeholderTextColor={Colors.dark.textMuted}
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
              placeholderTextColor={Colors.dark.textMuted}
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

          {showCondition && (
            <View style={styles.inputGroup}>
              <Text style={styles.label}>Condition *</Text>
              <View style={styles.chipRow}>
                {Object.entries(CONDITION_LABELS).map(([key, label]) => (
                  <Pressable
                    key={key}
                    style={[styles.chip, condition === key && styles.chipActive]}
                    onPress={() => setCondition(key as CreateListingRequestCondition)}
                  >
                    <Text style={[styles.chipText, condition === key && styles.chipTextActive]}>
                      {label}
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
            <Pressable
              style={styles.mapPickerButton}
              onPress={() => {
                (globalThis as any).__locationPickerCallback = (result: { lat: string; lng: string; name: string }) => {
                  if (result.name) {
                    const cityMatch = NAMIBIAN_CITIES.find((c) =>
                      result.name.toLowerCase().includes(c.toLowerCase())
                    );
                    setCity(cityMatch || result.name.split(",")[0].trim());
                  }
                };
                router.push("/location-picker");
              }}
            >
              <Feather name="map-pin" size={18} color={Colors.dark.accent} />
              <Text style={styles.mapPickerText}>Pick from map</Text>
            </Pressable>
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
            <ActivityIndicator color={Colors.dark.background} />
          ) : (
            <Text style={styles.postButtonText}>Post Listing</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 0,
    backgroundColor: Colors.dark.primary,
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.white,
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
    borderColor: Colors.dark.primary,
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  addImageText: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.primary,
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
    color: Colors.dark.textSecondary,
  },
  input: {
    backgroundColor: Colors.dark.white,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.text,
    borderWidth: 1,
    borderColor: "#E0E0E0",
  },
  inputText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.text,
  },
  placeholderText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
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
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: Colors.dark.white,
    borderWidth: 1.5,
    borderColor: "#E0E0E0",
  },
  chipActive: {
    backgroundColor: "#D0E8E8",
    borderColor: Colors.dark.accent,
    borderWidth: 2,
  },
  chipText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.textSecondary,
  },
  chipTextActive: {
    color: Colors.dark.text,
    fontFamily: "Inter_600SemiBold",
  },
  cityList: {
    backgroundColor: Colors.dark.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    overflow: "hidden",
  },
  mapPickerButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  mapPickerText: {
    fontSize: 14,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.accent,
  },
  cityItem: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.dark.border,
  },
  cityItemActive: {
    backgroundColor: Colors.dark.primaryMuted,
  },
  cityText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.text,
  },
  cityTextActive: {
    color: Colors.dark.primary,
    fontFamily: "Inter_600SemiBold",
  },
  bottomBar: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: Colors.dark.border,
    backgroundColor: Colors.dark.tabBar,
  },
  postButton: {
    backgroundColor: Colors.dark.primary,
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
    color: Colors.dark.white,
  },
});
