import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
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
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ApiError,
  useUpdateMyShop,
  useUploadShopImage,
  type ErrorResponse,
} from "@workspace/api-client-react";

import type { ColorPalette } from "@/constants/colors";
import { useColors } from "@/context/ThemeContext";
import { useShop } from "@/context/ShopContext";
import { resolveImageUri } from "@/lib/imageUrl";
import { pickShopBrandingAsset } from "@/lib/pickShopBrandingAsset";

type ImageKind = "logo" | "banner" | "vendor";

const BIO_MAX = 1000;
const NAME_MAX = 80;
const ADDRESS_MAX = 500;

/**
 * Approved-shop edit screen — Task #257.
 *
 * Lets an approved owner update bio, branding (logo/banner), vendor
 * identity (first/last name + headshot) and shop address. Shop name and
 * city are intentionally read-only because changing them affects
 * marketplace routing and admin re-review is required; the user wanted a
 * gentle "contact support" hint instead of hiding them outright. TIN
 * compliance fields are also locked here — those route through the apply
 * flow when the certificate expires.
 */
export default function EditShopScreen() {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { shop, refresh } = useShop();

  const [bio, setBio] = useState("");
  const [vendorFirstName, setVendorFirstName] = useState("");
  const [vendorLastName, setVendorLastName] = useState("");
  const [shopAddress, setShopAddress] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [bannerUrl, setBannerUrl] = useState("");
  const [vendorImageUrl, setVendorImageUrl] = useState("");
  const [uploadingKind, setUploadingKind] = useState<ImageKind | null>(null);
  const [saving, setSaving] = useState(false);

  const uploadImageMutation = useUploadShopImage();
  const updateMutation = useUpdateMyShop();

  // Hydrate once when the shop arrives so we don't blow away user edits
  // on subsequent context re-renders.
  const hydratedRef = useRef(false);
  useEffect(() => {
    if (hydratedRef.current) return;
    if (!shop) return;
    setBio(shop.bio ?? "");
    setVendorFirstName(shop.vendorFirstName ?? "");
    setVendorLastName(shop.vendorLastName ?? "");
    setShopAddress(shop.shopAddress ?? "");
    setLogoUrl(shop.logoUrl ?? "");
    setBannerUrl(shop.bannerUrl ?? "");
    setVendorImageUrl(shop.vendorImageUrl ?? "");
    hydratedRef.current = true;
  }, [shop]);

  const buildImagePart = async (uri: string): Promise<Blob> => {
    if (uri.startsWith("data:")) {
      const response = await fetch(uri);
      return await response.blob();
    }
    return {
      uri,
      name: "shop-image.jpg",
      type: "image/jpeg",
    } as unknown as Blob;
  };

  const pickImage = async (kind: ImageKind) => {
    if (uploadingKind !== null) return;
    const asset = await pickShopBrandingAsset(kind);
    if (!asset) return;
    setUploadingKind(kind);
    try {
      const blob = await buildImagePart(asset.uri);
      const uploaded = await uploadImageMutation.mutateAsync({
        data: {
          image: blob,
          fileName: `shop_${kind}_${Date.now()}.jpg`,
        },
      });
      if (kind === "logo") setLogoUrl(uploaded.url);
      else if (kind === "banner") setBannerUrl(uploaded.url);
      else setVendorImageUrl(uploaded.url);
    } catch (e: unknown) {
      const msg =
        e instanceof Error && e.message ? e.message : "Failed to upload image";
      Alert.alert("Upload failed", msg);
    } finally {
      setUploadingKind(null);
    }
  };

  const removeImage = (kind: ImageKind) => {
    if (kind === "logo") setLogoUrl("");
    else if (kind === "banner") setBannerUrl("");
    else setVendorImageUrl("");
  };

  const trimmedFirst = vendorFirstName.trim();
  const trimmedLast = vendorLastName.trim();
  const trimmedAddress = shopAddress.trim();
  const trimmedBio = bio.trim();
  const bioOver = bio.length > BIO_MAX;
  const addressOver = shopAddress.length > ADDRESS_MAX;
  const firstOver = vendorFirstName.length > NAME_MAX;
  const lastOver = vendorLastName.length > NAME_MAX;

  const canSave =
    !saving &&
    uploadingKind === null &&
    !bioOver &&
    !addressOver &&
    !firstOver &&
    !lastOver;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      // Empty strings → null so we can clear optional fields. Mandatory
      // fields (vendor name, address) fall back to the existing value
      // rather than nulling them.
      await updateMutation.mutateAsync({
        data: {
          bio: trimmedBio.length === 0 ? null : trimmedBio,
          logoUrl: logoUrl.length === 0 ? null : logoUrl,
          bannerUrl: bannerUrl.length === 0 ? null : bannerUrl,
          vendorImageUrl:
            vendorImageUrl.length === 0 ? null : vendorImageUrl,
          vendorFirstName:
            trimmedFirst.length === 0 ? null : trimmedFirst,
          vendorLastName: trimmedLast.length === 0 ? null : trimmedLast,
          shopAddress: trimmedAddress.length === 0 ? null : trimmedAddress,
        },
      });
      await refresh();
      Alert.alert("Saved", "Your shop has been updated.");
      router.back();
    } catch (err: unknown) {
      let message = "Couldn't save your changes, try again.";
      if (err instanceof ApiError) {
        const data = err.data as ErrorResponse | null;
        if (typeof data?.error === "string") message = data.error;
        else if (err.status === 403)
          message = "Some fields can't be edited right now.";
      }
      Alert.alert("Save failed", message);
    } finally {
      setSaving(false);
    }
  };

  if (!shop) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={{ flex: 1, backgroundColor: colors.background }}
    >
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Feather name="arrow-left" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.headerTitle}>Edit shop</Text>
        <View style={{ width: 22 }} />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.body,
          { paddingBottom: insets.bottom + 120 },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      >
        {/* Locked basics */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Shop basics</Text>
          <View style={styles.lockedRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.lockedLabel}>Shop name</Text>
              <Text style={styles.lockedValue}>{shop.name}</Text>
            </View>
            <Feather name="lock" size={16} color={colors.textMuted} />
          </View>
          {shop.city ? (
            <View style={styles.lockedRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.lockedLabel}>City</Text>
                <Text style={styles.lockedValue}>{shop.city}</Text>
              </View>
              <Feather name="lock" size={16} color={colors.textMuted} />
            </View>
          ) : null}
          <Text style={styles.lockedHint}>
            Contact support to change your shop name or city.
          </Text>
        </View>

        {/* Bio */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Shop bio</Text>
          <TextInput
            style={[styles.input, styles.multiline]}
            value={bio}
            onChangeText={setBio}
            placeholder="What does your shop sell? What makes it special?"
            placeholderTextColor={colors.textMuted}
            multiline
            textAlignVertical="top"
            maxLength={BIO_MAX + 50}
            editable={!saving}
          />
          <Text
            style={[styles.counter, bioOver && styles.counterOver]}
          >{`${bio.length} / ${BIO_MAX}`}</Text>
        </View>

        {/* Branding */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Branding</Text>
          <ImageSlot
            kind="logo"
            label="Logo (square)"
            uri={logoUrl}
            onPick={() => pickImage("logo")}
            onRemove={() => removeImage("logo")}
            uploading={uploadingKind === "logo"}
            disabled={saving}
            colors={colors}
            styles={styles}
          />
          <ImageSlot
            kind="banner"
            label="Banner (3:1)"
            uri={bannerUrl}
            onPick={() => pickImage("banner")}
            onRemove={() => removeImage("banner")}
            uploading={uploadingKind === "banner"}
            disabled={saving}
            colors={colors}
            styles={styles}
            wide
          />
        </View>

        {/* Vendor */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>About the seller</Text>
          <Text style={styles.fieldLabel}>First name</Text>
          <TextInput
            style={styles.input}
            value={vendorFirstName}
            onChangeText={setVendorFirstName}
            placeholder="First name"
            placeholderTextColor={colors.textMuted}
            editable={!saving}
            maxLength={NAME_MAX + 10}
          />
          <Text style={styles.fieldLabel}>Last name</Text>
          <TextInput
            style={styles.input}
            value={vendorLastName}
            onChangeText={setVendorLastName}
            placeholder="Last name"
            placeholderTextColor={colors.textMuted}
            editable={!saving}
            maxLength={NAME_MAX + 10}
          />
          <Text style={styles.fieldLabel}>Headshot (optional)</Text>
          <ImageSlot
            kind="vendor"
            label="Vendor photo"
            uri={vendorImageUrl}
            onPick={() => pickImage("vendor")}
            onRemove={() => removeImage("vendor")}
            uploading={uploadingKind === "vendor"}
            disabled={saving}
            colors={colors}
            styles={styles}
          />
          <Text style={styles.fieldLabel}>Shop address</Text>
          <TextInput
            style={[styles.input, styles.multiline]}
            value={shopAddress}
            onChangeText={setShopAddress}
            placeholder="Street, suburb, city"
            placeholderTextColor={colors.textMuted}
            multiline
            textAlignVertical="top"
            editable={!saving}
            maxLength={ADDRESS_MAX + 50}
          />
          {addressOver ? (
            <Text style={styles.counterOver}>
              Address must be under {ADDRESS_MAX} characters.
            </Text>
          ) : null}
        </View>
      </ScrollView>

      <View
        style={[
          styles.footer,
          { paddingBottom: insets.bottom > 0 ? insets.bottom : 16 },
        ]}
      >
        <Pressable
          style={[styles.saveBtn, !canSave && styles.saveBtnDisabled]}
          onPress={handleSave}
          disabled={!canSave}
          accessibilityLabel="Save shop changes"
        >
          {saving ? (
            <ActivityIndicator color={colors.white} />
          ) : (
            <Text style={styles.saveBtnText}>Save changes</Text>
          )}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

interface ImageSlotProps {
  kind: ImageKind;
  label: string;
  uri: string;
  onPick: () => void;
  onRemove: () => void;
  uploading: boolean;
  disabled: boolean;
  wide?: boolean;
  colors: ColorPalette;
  styles: ReturnType<typeof createStyles>;
}

function ImageSlot({
  label,
  uri,
  onPick,
  onRemove,
  uploading,
  disabled,
  wide,
  colors,
  styles,
}: ImageSlotProps) {
  const resolved = uri ? resolveImageUri(uri) : null;
  return (
    <View style={styles.imageSlot}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Pressable
        onPress={onPick}
        disabled={disabled || uploading}
        style={[
          styles.imagePreview,
          wide ? styles.imagePreviewWide : styles.imagePreviewSquare,
          uploading && { opacity: 0.6 },
        ]}
      >
        {resolved ? (
          <Image
            source={{ uri: resolved }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
          />
        ) : (
          <View style={styles.imagePlaceholder}>
            <Feather name="image" size={28} color={colors.textMuted} />
            <Text style={styles.imagePlaceholderText}>Tap to add</Text>
          </View>
        )}
        {uploading ? (
          <View style={styles.uploadOverlay}>
            <ActivityIndicator color={colors.white} />
          </View>
        ) : null}
      </Pressable>
      {uri ? (
        <Pressable
          onPress={onRemove}
          disabled={disabled || uploading}
          style={styles.removeBtn}
        >
          <Feather name="trash-2" size={14} color={colors.text} />
          <Text style={styles.removeBtnText}>Remove</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    center: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.background,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
      backgroundColor: c.background,
    },
    headerTitle: {
      fontSize: 17,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    body: {
      paddingHorizontal: 16,
      paddingTop: 16,
    },
    section: {
      marginBottom: 24,
    },
    sectionLabel: {
      fontSize: 13,
      fontFamily: "Inter_700Bold",
      color: c.textSecondary,
      textTransform: "uppercase",
      letterSpacing: 0.6,
      marginBottom: 10,
    },
    fieldLabel: {
      fontSize: 13,
      fontFamily: "Inter_400Regular",
      color: c.textSecondary,
      marginBottom: 6,
      marginTop: 12,
    },
    input: {
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      fontFamily: "Inter_400Regular",
      color: c.text,
    },
    multiline: {
      minHeight: 96,
      paddingTop: 12,
    },
    counter: {
      fontSize: 11,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      textAlign: "right",
      marginTop: 6,
    },
    counterOver: {
      color: "#D9534F",
      fontSize: 12,
      marginTop: 6,
    },
    lockedRow: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 12,
      paddingVertical: 12,
      marginBottom: 8,
    },
    lockedLabel: {
      fontSize: 11,
      color: c.textMuted,
      fontFamily: "Inter_400Regular",
      marginBottom: 2,
    },
    lockedValue: {
      fontSize: 15,
      color: c.text,
      fontFamily: "Inter_400Regular",
    },
    lockedHint: {
      fontSize: 12,
      color: c.textMuted,
      fontFamily: "Inter_400Regular",
      marginTop: 4,
    },
    imageSlot: {
      marginBottom: 12,
    },
    imagePreview: {
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
    },
    imagePreviewSquare: {
      width: 140,
      height: 140,
    },
    imagePreviewWide: {
      width: "100%",
      aspectRatio: 3,
    },
    imagePlaceholder: {
      alignItems: "center",
      justifyContent: "center",
    },
    imagePlaceholderText: {
      marginTop: 6,
      fontSize: 12,
      color: c.textMuted,
      fontFamily: "Inter_400Regular",
    },
    uploadOverlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0,0,0,0.35)",
      alignItems: "center",
      justifyContent: "center",
    },
    removeBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: 6,
    },
    removeBtnText: {
      fontSize: 12,
      color: c.text,
      fontFamily: "Inter_400Regular",
    },
    footer: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: c.background,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
      paddingHorizontal: 16,
      paddingTop: 12,
    },
    saveBtn: {
      backgroundColor: c.accent,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    saveBtnDisabled: {
      opacity: 0.5,
    },
    saveBtnText: {
      color: c.white,
      fontSize: 15,
      fontFamily: "Inter_700Bold",
    },
  });
